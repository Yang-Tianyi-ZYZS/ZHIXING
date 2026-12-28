use crate::{
    db::{Database, ReminderJob, now_utc, today_key},
    error::{AppError, AppResult},
    m1::{TaskDetail, TaskPatch},
};
use chrono::{Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, SecondsFormat, Utc};
use rusqlite::params;
use uuid::Uuid;

// The same occurrence generated offline on two devices must have one stable ID.
fn successor(id: &str) -> String {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(format!("zhixing:next:{id}").as_bytes());
    let mut bytes = [0; 16];
    bytes.copy_from_slice(&hash[..16]);
    uuid::Builder::from_random_bytes(bytes)
        .into_uuid()
        .to_string()
}

fn invalid() -> AppError {
    AppError::Message("请检查日期、时间或重复规则。".into())
}
fn day(s: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| invalid())
}
fn stamp(s: &str) -> AppResult<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").map_err(|_| invalid())
}

pub fn relative_reminder(
    date: &Option<String>,
    time: &Option<String>,
    mins: i64,
) -> AppResult<Option<String>> {
    if mins > 525600 {
        return Err(invalid());
    }
    let (Some(d), Some(t)) = (date, time) else {
        return Err(AppError::Message(
            "提前提醒需要先设置截止日期和时刻。".into(),
        ));
    };
    let at = stamp(&format!("{d}T{t}"))? - Duration::minutes(mins);
    Ok(Some(at.format("%Y-%m-%dT%H:%M").to_string()))
}

#[allow(clippy::too_many_arguments)]
pub fn validate(
    start: &Option<String>,
    end: &Option<String>,
    from: &Option<String>,
    until: &Option<String>,
    due: &Option<String>,
    time: &Option<String>,
    alert: &Option<String>,
    rule: &str,
) -> AppResult<()> {
    for d in [start, end, due].into_iter().flatten() {
        day(d)?;
    }
    for t in [from, until, time].into_iter().flatten() {
        NaiveTime::parse_from_str(t, "%H:%M").map_err(|_| invalid())?;
    }
    if start == end && until.is_some() && from >= until {
        return Err(AppError::Message("结束时间需要晚于开始时间。".into()));
    }
    if let Some(at) = alert {
        stamp(at)?;
    }
    if !rule.is_empty() {
        if start.is_none() && due.is_none() && alert.is_none() {
            return Err(invalid());
        }
        next_day(Local::now().date_naive(), rule)?;
    }
    Ok(())
}

// Reminders are wall times, not absolute instants. Pick the first occurrence
// of a repeated minute and the first available minute after a gap.
fn resolve_wall(
    wall: NaiveDateTime,
    mut lookup: impl FnMut(NaiveDateTime) -> chrono::LocalResult<chrono::DateTime<Utc>>,
) -> AppResult<chrono::DateTime<Utc>> {
    for minute in 0..=1440 {
        let candidate = wall.checked_add_signed(Duration::minutes(minute)).ok_or_else(invalid)?;
        if let Some(instant) = lookup(candidate).earliest() {
            return Ok(instant);
        }
    }
    Err(invalid())
}

fn fire_time(at: &str, advance: i64) -> AppResult<String> {
    // Resolve the deadline first, then subtract elapsed time across DST.
    let lead = Duration::minutes(advance.clamp(0, 525600));
    let wall = stamp(at)?.checked_add_signed(lead).ok_or_else(invalid)?;
    let due = resolve_wall(wall, |t| {
        t.and_local_timezone(Local).map(|dt| dt.with_timezone(&Utc))
    })?;
    Ok((due - lead).to_rfc3339_opts(SecondsFormat::Millis, true))
}

fn mainland_workday(date: NaiveDate) -> bool {
    use std::{collections::HashMap, sync::LazyLock};
    static ADJUSTED: LazyLock<HashMap<NaiveDate, bool>> = LazyLock::new(|| {
        let calendar: HashMap<String, Vec<Vec<serde_json::Value>>> =
            serde_json::from_str(include_str!("../../src/lib/mainlandSchedule.json"))
                .expect("compiled holiday calendar");
        let mut adjusted = HashMap::new();
        for (year, periods) in calendar {
            let parse = |md: &serde_json::Value| {
                NaiveDate::parse_from_str(&format!("{year}{}", md.as_str().unwrap()), "%Y%m%d").unwrap()
            };
            for period in periods {
                let first = parse(&period[1]);
                for i in 0..period[2].as_i64().unwrap() {
                    adjusted.insert(first + Duration::days(i), false);
                }
                for day in &period[3..] {
                    adjusted.insert(parse(day), true);
                }
            }
        }
        adjusted
    });
    ADJUSTED.get(&date).copied().unwrap_or_else(|| date.weekday().num_days_from_monday() < 5)
}

fn next_day(date: NaiveDate, rule: &str) -> AppResult<NaiveDate> {
    match rule {
        "daily" => Ok(date + Duration::days(1)),
        "workdays-jp" => {
            static HOLIDAYS: std::sync::LazyLock<serde_json::Value> = std::sync::LazyLock::new(||
                serde_json::from_str(include_str!("../../src/lib/japanSchedule.json"))
                    .expect("compiled Japan calendar"));
            let mut next = date.succ_opt().ok_or_else(invalid)?;
            while next.weekday().num_days_from_monday() >= 5 || HOLIDAYS.get(next.to_string()).is_some() {
                next = next.succ_opt().ok_or_else(invalid)?;
            }
            Ok(next)
        }
        "workdays-cn" => {
            let mut next = date.succ_opt().ok_or_else(invalid)?;
            while !mainland_workday(next) {
                next = next.succ_opt().ok_or_else(invalid)?;
            }
            Ok(next)
        }
        // ISO weekdays 1 (Monday) through 7 (Sunday), strictly increasing.
        // The two legacy region rules above still apply to existing tasks.
        rule if rule.starts_with("workdays-") => {
            let days = &rule.as_bytes()[b"workdays-".len()..];
            if days.is_empty() || days.len() > 7
                || !days.iter().all(|d| (b'1'..=b'7').contains(d))
                || days.windows(2).any(|pair| pair[0] >= pair[1])
            {
                return Err(invalid());
            }
            let mut next = date;
            for _ in 0..7 {
                next = next.succ_opt().ok_or_else(invalid)?;
                if days.contains(&(b'0' + next.weekday().number_from_monday() as u8)) {
                    return Ok(next);
                }
            }
            Err(invalid())
        }
        "weekdays" => Ok(date
            + Duration::days(match date.weekday().num_days_from_monday() {
                4 => 3,
                5 => 2,
                _ => 1,
            })),
        "weekly" => Ok(date + Duration::days(7)),
        _ => {
            let anchor = rule
                .strip_prefix("monthly:")
                .and_then(|s| s.parse::<u32>().ok())
                .filter(|v| (1..=31).contains(v))
                .ok_or_else(invalid)?;
            let month = date
                .with_day(1)
                .unwrap()
                .checked_add_months(chrono::Months::new(1))
                .ok_or_else(invalid)?;
            let last = month
                .checked_add_months(chrono::Months::new(1))
                .ok_or_else(invalid)?
                - Duration::days(1);
            month.with_day(anchor.min(last.day())).ok_or_else(invalid)
        }
    }
}

// Completion may happen several cycles late. Keep the requested weekday or
// month day, and preserve the reminder offset of tasks created by older builds.
fn next_interval(
    anchor: NaiveDate,
    rule: &str,
    reminder: Option<&str>,
    now: NaiveDateTime,
) -> AppResult<Duration> {
    let mut next = next_day(anchor, rule)?;
    if let Some(value) = reminder {
        let alert = stamp(value)?;
        while alert + (next - anchor) <= now {
            next = next_day(next, rule)?;
        }
    }
    Ok(next - anchor)
}

fn repeat_anchor(task: &TaskDetail) -> AppResult<NaiveDate> {
    day(task
        .plan_start
        .as_deref()
        .or(task.due_date.as_deref())
        .or_else(|| task.remind_at.as_deref()?.get(..10))
        .ok_or_else(invalid)?)
}

// Unlike completion, skipping keeps today's occurrence even after its alert.
// Preserve the offset between a legacy plan's start and its deadline.
fn jump_interval(anchor: NaiveDate, rule: &str, elapsed: Duration) -> AppResult<Duration> {
    let target = anchor.checked_add_signed(elapsed).ok_or_else(invalid)?;
    let next = match rule {
        "weekly" => return Ok(Duration::weeks((elapsed.num_days() + 6) / 7)),
        rule if rule.starts_with("monthly:") => {
            let previous = target
                .with_day(1)
                .and_then(|d| d.pred_opt())
                .ok_or_else(invalid)?;
            let candidate = next_day(previous, rule)?;
            if candidate < target {
                next_day(candidate, rule)?
            } else {
                candidate
            }
        }
        _ => next_day(target.pred_opt().ok_or_else(invalid)?, rule)?,
    };
    Ok(next - anchor)
}

fn shifted_date(value: Option<String>, delta: Duration) -> AppResult<Option<String>> {
    value
        .map(|s| {
            Ok(day(&s)?
                .checked_add_signed(delta)
                .ok_or_else(invalid)?
                .to_string())
        })
        .transpose()
}

fn shifted_alert(value: Option<String>, delta: Duration) -> AppResult<Option<String>> {
    value
        .map(|s| {
            Ok(stamp(&s)?
                .checked_add_signed(delta)
                .ok_or_else(invalid)?
                .format("%Y-%m-%dT%H:%M")
                .to_string())
        })
        .transpose()
}

#[tauri::command]
pub fn jump_to_today(
    state: tauri::State<crate::AppState>,
    task_id: String,
    expected_date: String,
) -> AppResult<TaskDetail> {
    let task = crate::lock_db(&state)?.jump_to_today(&task_id, &expected_date)?;
    state.reminder.wake();
    Ok(task)
}

impl Database {
    pub fn complete_with_status(&mut self, id: &str) -> AppResult<(bool, bool)> {
        self.atomic(|d| {
            if d.get_task(id)?.completed {
                return Ok((false, false));
            }
            let prior = d.has_successor(id)?;
            d.complete_task(id)?;
            Ok((true, !prior && d.has_successor(id)?))
        })
    }

    // A snooze is a device-local delivery change, never a change to the
    // occurrence's schedule. New IDs keep each delivery log independent.
    pub fn snooze_alert(&mut self, id: &str) -> AppResult<()> {
        self.atomic(|d| {
            let fire =
                (Utc::now() + Duration::minutes(10)).to_rfc3339_opts(SecondsFormat::Millis, true);
            let added = d.conn.execute(
                "INSERT INTO reminder_jobs(id,kind,title,fire_at,status,created_at)
                 SELECT ?1,r.kind,t.title,?2,'pending',?3 FROM reminder_jobs r
                 JOIN tasks t ON t.id=substr(r.kind, instr(r.kind, ':')+1)
                 WHERE r.id=?4 AND r.kind GLOB 'task:*' AND r.status IN ('missed','sent','failed')
                 AND t.completed_at IS NULL AND t.deleted_at IS NULL",
                params![format!("snooze:{}", Uuid::new_v4()), fire, now_utc(), id],
            )?;
            if added != 1 {
                return Err(AppError::Message("提醒已变更，请刷新后重试。".into()));
            }
            d.dismiss_alert(id)
        })
    }

    // Nested edits (new task + parsed dates, completion + next occurrence) commit together.
    pub fn atomic<T>(&mut self, f: impl FnOnce(&mut Self) -> AppResult<T>) -> AppResult<T> {
        self.conn.execute_batch("SAVEPOINT edit_task")?;
        let result = f(self);
        if result.is_err() {
            self.conn.execute_batch("ROLLBACK TO edit_task")?;
        }
        self.conn.execute_batch("RELEASE edit_task")?;
        result
    }

    pub fn migrate_schedule(&self) -> AppResult<()> {
        self.conn.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_previous ON tasks(previous_id);
        CREATE INDEX IF NOT EXISTS ix_task_job ON reminder_jobs(kind,status);
        UPDATE reminder_jobs SET status='missed' WHERE kind LIKE 'task:%' AND status='claimed';",
        )?;
        Ok(())
    }

    // Called inside a savepoint. Do not recreate jobs or disturb sent,
    // claimed, missed, test or elapsed-time snooze deliveries.
    pub(crate) fn rebase_pending(&self, zone: &str) -> AppResult<()> {
        let mut q = self.conn.prepare(
            "SELECT j.id, t.remind_at, t.advance, j.fire_at
             FROM reminder_jobs j JOIN tasks t ON t.id=substr(j.kind,6)
             WHERE j.status='pending' AND j.kind GLOB 'task:*' AND j.id NOT LIKE 'snooze:%'
             AND t.completed_at IS NULL AND t.deleted_at IS NULL AND t.remind_at IS NOT NULL
             AND NOT (coalesce(abs((julianday(j.fire_at)-julianday(j.created_at))*86400-600)<1,0)
               AND EXISTS(SELECT 1 FROM reminder_jobs old WHERE old.kind=j.kind
                          AND old.status='read' AND old.created_at <= j.created_at))")?;
        // Legacy snoozes had UUIDs but always followed a read job with a ten-minute delay.
        let rows = q.query_map([], |row| Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?,
            row.get::<_,i64>(2)?,row.get::<_,String>(3)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, at, advance, previous) in rows {
            let fire = fire_time(&at, advance)?;
            if fire != previous {
                self.conn.execute("UPDATE reminder_jobs SET fire_at=?1 WHERE id=?2 AND status='pending'",
                    params![fire, id])?;
            }
        }
        self.conn.execute("INSERT INTO meta(key,value) VALUES('timezone',?1)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value<>excluded.value", [zone])?;
        Ok(())
    }

    pub fn sync_reminder(&self, id: &str) -> AppResult<()> {
        let kind = format!("task:{id}");
        self.conn.execute("UPDATE reminder_jobs SET status='cancelled' WHERE kind=?1 AND status NOT IN ('cancelled','read')",[&kind])?;
        let (title,at,advance):(String,Option<String>,i64)=self.conn.query_row(
            "SELECT title, CASE WHEN completed_at IS NULL AND deleted_at IS NULL THEN remind_at END,advance FROM tasks WHERE id=?1",
            [id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        if let Some(at) = at {
            let fire = fire_time(&at, advance)?;
            self.conn.execute("INSERT INTO reminder_jobs(id,kind,title,fire_at,status,created_at) VALUES(?1,?2,?3,?4,'pending',?5)",
                params![Uuid::new_v4().to_string(),kind,title,fire,now_utc()])?;
        }
        Ok(())
    }

    pub fn alerts(&self) -> AppResult<Vec<ReminderJob>> {
        let mut stmt = self.conn.prepare(
            "SELECT r.id, r.kind, t.title, r.fire_at, r.status, t.id
             FROM reminder_jobs r JOIN tasks t ON t.id=substr(r.kind, instr(r.kind, ':')+1)
             WHERE r.kind GLOB 'task:*' AND r.status IN ('missed','sent','failed')
               AND t.completed_at IS NULL AND t.deleted_at IS NULL ORDER BY r.fire_at DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(ReminderJob {
                id: r.get(0)?,
                kind: r.get(1)?,
                task_id: Some(r.get(5)?),
                title: r.get(2)?,
                fire_at: r.get(3)?,
                status: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
    pub fn dismiss_alert(&self, id: &str) -> AppResult<()> {
        self.conn.execute("UPDATE reminder_jobs SET status='read' WHERE id=?1 AND status IN ('missed','sent','failed')",[id])?;
        Ok(())
    }
    pub fn collect_missed(&self) -> AppResult<usize> {
        let limit =
            (Utc::now() - Duration::seconds(90)).to_rfc3339_opts(SecondsFormat::Millis, true);
        Ok(self.conn.execute("UPDATE reminder_jobs SET status='missed' WHERE status='pending' AND kind LIKE 'task:%' AND fire_at<?1",[limit])?)
    }

    fn has_successor(&self, id: &str) -> AppResult<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM tasks WHERE previous_id=?1)",
            [id],
            |r| r.get::<_, bool>(0),
        )?)
    }

    // Move the open occurrence in place. No artificial completions, new task
    // IDs or reset step progress when several intervals have been missed.
    fn jump_to_today(&mut self, id: &str, expected_date: &str) -> AppResult<TaskDetail> {
        self.atomic(|db| {
            let t = db.get_task(id)?;
            let current = t.due_date.as_deref()
                .or(t.plan_end.as_deref())
                .or(t.plan_start.as_deref())
                .or_else(|| t.remind_at.as_deref()?.get(..10));
            let today = day(&today_key())?;
            let due = day(expected_date)?;
            if t.completed || t.repeat_rule.is_empty() || current != Some(expected_date)
                || due >= today
                || !db.conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM tasks t JOIN lists l ON l.id=t.list_id
                     WHERE t.id=?1 AND t.deleted_at IS NULL AND l.deleted_at IS NULL AND l.archived_at IS NULL)",
                    [id], |r| r.get::<_, bool>(0),
                )?
            {
                return Err(AppError::Message("时间设置已变更，已取消本次操作。".into()));
            }
            if db.has_successor(id)? {
                return Err(AppError::Message("该任务已有下一期，请在下一期上操作。".into()));
            }
            let delta = jump_interval(repeat_anchor(&t)?, &t.repeat_rule, today - due)?;
            let shift = |value| shifted_date(value, delta);
            for step in t.steps {
                if step.plan_start.is_some() || step.plan_end.is_some() {
                    db.conn.execute(
                        "UPDATE steps SET plan_start=?1, plan_end=?2 WHERE id=?3 AND task_id=?4",
                        params![shift(step.plan_start)?, shift(step.plan_end)?, step.id, id],
                    )?;
                }
            }
            let task = db.patch_inner(id, TaskPatch {
                plan_start: shift(t.plan_start)?,
                plan_end: shift(t.plan_end)?,
                due_date: shift(t.due_date)?,
                remind_at: shifted_alert(t.remind_at, delta)?,
                in_today: Some(true),
                ..Default::default()
            })?;
            // Preserve the configured time for future periods, without replaying
            // an elapsed reminder or immediately reporting it as missed.
            db.conn.execute(
                "UPDATE reminder_jobs SET status='cancelled'
                 WHERE kind=?1 AND status='pending' AND fire_at<=?2",
                params![format!("task:{id}"), now_utc()],
            )?;
            Ok(task)
        })
    }

    pub fn repeat_next(&mut self, id: &str) -> AppResult<()> {
        if self.has_successor(id)? {
            return Ok(());
        }
        let prev = self.get_task(id)?;
        let delta = next_interval(
            repeat_anchor(&prev)?,
            &prev.repeat_rule,
            prev.remind_at.as_deref(),
            Local::now().naive_local(),
        )?;
        let shift = |value| shifted_date(value, delta);
        let alert = shifted_alert(prev.remind_at, delta)?;
        let new_id = successor(id);
        if self.was_purged_task(&new_id)? {
            return Ok(());
        }
        self.conn.execute("INSERT INTO tasks(id, list_id,title,importance,description,notes,sort_order,progress,created_at,updated_at,revision,plan_start,plan_end,plan_from,plan_until,due_date,due_time,remind_at,advance,repeat_rule,previous_id)
        SELECT ?1,list_id,title,importance,description,notes,sort_order,0,?2,?2,1,?3,?4,plan_from,plan_until,?5,due_time,?6,advance,repeat_rule,id FROM tasks WHERE id=?7",
        params![new_id,now_utc(),shift(prev.plan_start)?,shift(prev.plan_end)?,shift(prev.due_date)?,alert,id])?;
        for st in prev.steps {
            self.conn.execute("INSERT INTO steps(id,task_id,title,done,sort_order,weight,plan_start,plan_end,plan_from,plan_until) VALUES(?1,?2,?3,0,?4,?5,?6,?7,?8,?9)",params![successor(&st.id),new_id,st.title,st.sort_order,st.weight,shift(st.plan_start)?,shift(st.plan_end)?,st.plan_from,st.plan_until])?;
        }
        self.sync_reminder(&new_id)
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jump_keeps_the_first_matching_occurrence_on_or_after_today() {
        for (rule, from, today, expected) in [
            ("daily", "2021-01-01", "2026-12-19", "2026-12-19"),
            ("weekdays", "2026-12-11", "2026-12-19", "2026-12-21"),
            ("weekly", "2026-12-11", "2026-12-25", "2026-12-25"),
            ("weekly", "2026-12-11", "2026-12-19", "2026-12-25"),
            ("monthly:31", "2027-12-31", "2028-02-29", "2028-02-29"),
            ("monthly:31", "2028-02-29", "2028-03-01", "2028-03-31"),
            ("monthly:10", "2028-01-10", "2028-04-11", "2028-05-10"),
            ("workdays-67", "2026-01-10", "2026-02-13", "2026-02-14"),
            ("workdays-67", "2026-01-10", "2026-02-15", "2026-02-15"),
            ("workdays-cn", "2026-02-02", "2026-02-14", "2026-02-14"),
            ("workdays-cn", "2026-02-02", "2026-02-18", "2026-02-24"),
            ("workdays-jp", "2026-04-01", "2026-05-04", "2026-05-07"),
        ] {
            let anchor = day(from).unwrap();
            let delta = jump_interval(anchor, rule, day(today).unwrap() - anchor).unwrap();
            assert_eq!(anchor + delta, day(expected).unwrap(), "{rule} {today}");
        }
    }

    #[test]
    fn jump_moves_one_open_task_and_its_steps_without_replaying_alerts() {
        let _guard = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("zhixing-jump-{}", Uuid::new_v4()));
        unsafe { std::env::set_var("ZHIXING_DATA_DIR", &dir) };
        let mut db = Database::open().unwrap();
        unsafe { std::env::remove_var("ZHIXING_DATA_DIR") };
        let today = day(&today_key()).unwrap();
        let old = (today - Duration::days(9)).to_string();
        let yesterday = (today - Duration::days(1)).to_string();
        let before = (today - Duration::days(10)).to_string();
        let id = db.create_task_in_list("Daily", None, false).unwrap().id;
        let step = db.add_step(&id, "Step").unwrap().steps.remove(0);
        db.update_step(
            &step.id,
            crate::steps::StepPatch {
                plan_start: Some(before.clone()),
                plan_end: Some(old.clone()),
                progress: Some(42),
                ..Default::default()
            },
        )
        .unwrap();
        db.patch_task(
            &id,
            TaskPatch {
                due_date: Some(old.clone()),
                due_time: Some("09:00".into()),
                advance: Some(1440),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(db.jump_to_today(&id, &old).is_err()); // one-off
        db.patch_task(
            &id,
            TaskPatch {
                plan_start: Some(before.clone()),
                plan_end: Some(old.clone()),
                repeat_rule: Some("daily".into()),
                ..Default::default()
            },
        )
        .unwrap();
        db.collect_missed().unwrap();
        assert_eq!(db.alerts().unwrap().len(), 1);
        assert!(db.jump_to_today(&id, &yesterday).is_err()); // stale date
        db.conn
            .execute_batch(
                "CREATE TEMP TRIGGER fail_selection BEFORE INSERT ON today_selections
             BEGIN SELECT raise(ABORT, 'simulated failure'); END;",
            )
            .unwrap();
        assert!(db.jump_to_today(&id, &old).is_err());
        let original = db.get_task(&id).unwrap();
        assert_eq!(original.due_date.as_ref(), Some(&old));
        assert_eq!(original.steps[0].plan_start, Some(before));
        assert!(!original.in_today);
        db.conn
            .execute_batch("DROP TRIGGER fail_selection")
            .unwrap();

        let moved = db.jump_to_today(&id, &old).unwrap();
        assert!(moved.in_today && !moved.completed);
        assert_eq!(moved.progress, 42);
        assert_eq!(moved.plan_start.as_ref(), Some(&yesterday));
        assert_eq!(moved.due_date, Some(today.to_string()));
        assert_eq!(moved.due_time.as_deref(), Some("09:00"));
        assert_eq!(moved.remind_at, Some(format!("{yesterday}T09:00")));
        assert_eq!(moved.steps[0].id, step.id);
        assert_eq!(moved.steps[0].plan_start, Some(yesterday));
        assert_eq!(moved.steps[0].plan_end, moved.due_date);
        assert!(db.alerts().unwrap().is_empty());
        assert_eq!(db.collect_missed().unwrap(), 0);
        assert!(db.jump_to_today(&id, &old).is_err());
        assert!(db.jump_to_today(&id, &today.to_string()).is_err());
        let snapshot = db.task_snapshot().unwrap();
        assert_eq!(snapshot.open.len(), 1);
        assert!(snapshot.done.is_empty());

        let other = db.create_task_in_list("Repeat", None, false).unwrap().id;
        db.patch_task(
            &other,
            TaskPatch {
                repeat_rule: Some("daily".into()),
                due_date: Some(old.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        db.complete_task(&other).unwrap();
        assert!(db.jump_to_today(&other, &old).is_err());
        db.reopen_task(&other).unwrap();
        assert!(db.jump_to_today(&other, &old).is_err()); // successor exists
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn custom_workdays_validate_and_advance_across_weeks() {
        let start = day("2026-12-31").unwrap();
        for (rule, expected) in [
            ("workdays-4", "2027-01-07"),
            ("workdays-1234567", "2027-01-01"),
            ("workdays-67", "2027-01-02"),
            ("workdays-17", "2027-01-03"),
        ] {
            assert_eq!(next_day(start, rule).unwrap(), day(expected).unwrap());
        }
        for rule in ["workdays-", "workdays-0", "workdays-8", "workdays-22", "workdays-71", "workdays-６", "workdays-12x"] {
            assert!(next_day(start, rule).is_err());
        }
        let delta = next_interval(start, "workdays-467", Some("2026-12-31T08:00"),
            stamp("2027-01-02T08:00").unwrap()).unwrap();
        assert_eq!(start + delta, day("2027-01-03").unwrap());
    }

    #[test]
    fn japan_rule_skips_substitute_holidays_and_falls_back_to_weekdays() {
        assert_eq!(next_day(day("2026-05-01").unwrap(),"workdays-jp").unwrap(), day("2026-05-07").unwrap());
        assert_eq!(next_day(day("2030-01-04").unwrap(),"workdays-jp").unwrap(), day("2030-01-07").unwrap());
    }

    #[test]
    fn repeated_hour_uses_first_instant() {
        let wall = stamp("2026-11-01T01:30").unwrap();
        let first = stamp("2026-11-01T05:30").unwrap().and_utc();
        let second = first + Duration::hours(1);
        let resolved = resolve_wall(wall, |_| chrono::LocalResult::Ambiguous(first, second)).unwrap();
        assert_eq!(resolved, first);
    }

    #[test]
    fn gap_moves_to_first_valid_minute() {
        let start = stamp("2026-03-08T02:15").unwrap();
        let valid = stamp("2026-03-08T03:00").unwrap();
        let resolved = resolve_wall(start, |v| {
            if v >= valid { chrono::LocalResult::Single(v.and_utc()) }
            else { chrono::LocalResult::None }
        }).unwrap();
        assert_eq!(resolved.naive_utc(), valid);
    }

    #[test]
    fn snooze_only_reschedules_one_delivery_and_completion_reports_creation_once() {
        let _guard = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("zhixing-alert-{}", Uuid::new_v4()));
        unsafe { std::env::set_var("ZHIXING_DATA_DIR", &dir) };
        let mut db = Database::open().unwrap();
        unsafe { std::env::remove_var("ZHIXING_DATA_DIR") };
        let id = db.create_task_in_list("Daily", None, false).unwrap().id;
        let day = Local::now().date_naive() + Duration::days(2);
        let original = format!("{day}T09:00");
        db.patch_task(
            &id,
            crate::m1::TaskPatch {
                repeat_rule: Some("daily".into()),
                remind_at: Some(original.clone()),
                advance: Some(-1),
                ..Default::default()
            },
        )
        .unwrap();
        let expected = fire_time(&original, -1).unwrap();
        db.conn.execute("UPDATE reminder_jobs SET fire_at='2000-01-01T00:00:00.000Z'", []).unwrap();
        db.rebase_pending("test-zone").unwrap();
        let fire:String = db.conn.query_row("SELECT fire_at FROM reminder_jobs WHERE status='pending'", [], |r|r.get(0)).unwrap();
        assert_eq!(fire,expected);
        db.conn
            .execute("UPDATE reminder_jobs SET status='sent'", [])
            .unwrap();
        let job = db.alerts().unwrap().pop().unwrap();
        assert_eq!(job.task_id.as_deref(), Some(id.as_str()));
        assert_eq!(serde_json::to_value(&job).unwrap()["taskId"], id);
        db.snooze_alert(&job.id).unwrap();
        db.rebase_pending("test-zone-2").unwrap();
        assert!(db.snooze_alert(&job.id).is_err());
        assert!(db.alerts().unwrap().is_empty());
        assert_eq!(db.get_task(&id).unwrap().remind_at, Some(original));
        let time: String = db
            .conn
            .query_row(
                "SELECT fire_at FROM reminder_jobs WHERE status='pending'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let delay = (chrono::DateTime::parse_from_rfc3339(&time)
            .unwrap()
            .with_timezone(&Utc)
            - Utc::now())
        .num_seconds();
        assert!((590..=600).contains(&delay));
        assert_eq!(db.complete_with_status(&id).unwrap(), (true, true));
        assert_eq!(db.complete_with_status(&id).unwrap(), (false, false));
        let next: String = db
            .conn
            .query_row("SELECT id FROM tasks WHERE previous_id=?1", [&id], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(
            db.get_task(&next).unwrap().remind_at,
            Some(format!("{}T09:00", day + Duration::days(1)))
        );
        db.delete_task(&next).unwrap();
        db.reopen_task(&id).unwrap();
        assert_eq!(db.complete_with_status(&id).unwrap(), (true, false));
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn late_completion_schedules_only_the_next_future_alert() {
        for (rule, current, now, expected) in [
            ("daily", "2026-12-11", "2026-12-18T08:59", "2026-12-18"),
            ("weekdays", "2026-12-11", "2026-12-18T09:00", "2026-12-21"),
            ("weekly", "2026-12-11", "2026-12-19T15:30", "2026-12-25"),
            ("monthly:31", "2028-01-31", "2028-02-29T12:00", "2028-03-31"),
        ] {
            let anchor = day(current).unwrap();
            let delta = next_interval(
                anchor,
                rule,
                Some(&format!("{current}T09:00")),
                stamp(now).unwrap(),
            )
            .unwrap();
            assert_eq!(anchor + delta, day(expected).unwrap());
        }
    }

    #[test]
    fn chinese_workdays_skip_breaks_and_include_makeup_days_only_when_requested() {
        let next = |date| next_day(day(date).unwrap(), "workdays-cn").unwrap().to_string();
        assert_eq!(next("2026-02-13"), "2026-02-14");
        assert_eq!(next("2026-02-14"), "2026-02-24");
        assert_eq!(next("2027-02-04"), "2027-02-14");
        assert_eq!(next("2028-01-07"), "2028-01-10");
        assert_eq!(next_day(day("2026-02-13").unwrap(), "weekdays").unwrap(), day("2026-02-16").unwrap());
    }

    #[test]
    fn month_end_and_leap_year() {
        let d = next_day(day("2028-01-31").unwrap(), "monthly:31").unwrap();
        assert_eq!(d.to_string(), "2028-02-29");
        assert_eq!(next_day(d, "monthly:31").unwrap().to_string(), "2028-03-31");
    }
    #[test]
    fn reminder_can_fall_on_previous_day() {
        assert_eq!(
            relative_reminder(&Some("2027-01-01".into()), &Some("00:15".into()), 30)
                .unwrap()
                .unwrap(),
            "2026-12-31T23:45"
        );
    }
}
