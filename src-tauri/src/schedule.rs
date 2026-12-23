use crate::{
    db::{Database, ReminderJob, now_utc},
    error::{AppError, AppResult},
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

impl Database {
    pub fn complete_with_status(&mut self, id: &str) -> AppResult<(bool, bool)> {
        self.atomic(|d| {
            let existing = |db: &Database| -> AppResult<bool> {
                Ok(db.conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM tasks WHERE previous_id=?1)",
                    [id],
                    |r| r.get(0),
                )?)
            };
            if d.get_task(id)?.completed {
                return Ok((false, false));
            }
            let prior = existing(d)?;
            d.complete_task(id)?;
            Ok((true, !prior && existing(d)?))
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

    pub fn repeat_next(&mut self, id: &str) -> AppResult<()> {
        if self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM tasks WHERE previous_id=?1)",
            [id],
            |r| r.get::<_, bool>(0),
        )? {
            return Ok(());
        }
        let prev = self.get_task(id)?;
        let base = prev
            .plan_start
            .as_deref()
            .or(prev.due_date.as_deref())
            .or_else(|| prev.remind_at.as_deref()?.get(..10))
            .ok_or_else(invalid)?;
        let anchor = day(base)?;
        let delta = next_interval(
            anchor,
            &prev.repeat_rule,
            prev.remind_at.as_deref(),
            Local::now().naive_local(),
        )?;
        let shift = |d: Option<String>| -> AppResult<Option<String>> {
            d.map(|v| Ok((day(&v)? + delta).to_string())).transpose()
        };
        let alert = prev
            .remind_at
            .map(|v| -> AppResult<String> {
                Ok((stamp(&v)? + delta).format("%Y-%m-%dT%H:%M").to_string())
            })
            .transpose()?;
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
