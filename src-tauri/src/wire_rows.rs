//! The only columns that may cross a device boundary. SQL identifiers are local constants.
use crate::{
    db::{Database, now_utc},
    error::{AppError, AppResult},
    schedule,
};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use uuid::Uuid;

pub type Fields = BTreeMap<String, Value>;
pub type Rows = BTreeMap<String, Fields>;
type Text = Option<String>;

pub fn check(ok: bool) -> AppResult<()> {
    if ok {
        Ok(())
    } else {
        Err(AppError::Message(
            "同步数据格式或版本不兼容，已停止应用该批次。".into(),
        ))
    }
}
pub fn valid(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id)
}
fn stamp(s: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(s).is_ok()
}
fn title(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 65536
}
fn day(d: &str) -> bool {
    chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok() && d.len() == 10
}

pub fn snapshot(d: &Database) -> AppResult<Rows> {
    let mut out = Rows::new();
    // json_patch omits a NULL description, preserving the legacy list shape
    // until a user writes one. An explicit empty string syncs a later clear.
    let mut stmt=d.conn.prepare("
    SELECT 'a/'||id,json_patch(
       json_object('name',name,'color',color,'icon',icon,'position',sort_order,'archived',archived_at,'created',created_at,'deleted',deleted_at),
       json_object('description',description)) FROM lists WHERE is_inbox=0
    UNION ALL SELECT 'b/'||id,json_object('title',title,'importance',importance,'notes',notes,'description',description,
       'location',json_array(CASE WHEN list_id=?1 THEN 'inbox' ELSE list_id END,removed_from),
       'progress',json_array(progress,progress_before_complete,completed_at),
       'schedule',json_array(plan_start,plan_end,plan_from,plan_until,due_date,due_time,remind_at,advance,repeat_rule),
       'previous',previous_id,'position',sort_order,'created',created_at,'deleted',deleted_at) FROM tasks
    UNION ALL SELECT 'c/'||id,json_object('parent',task_id,'title',title,'done',done,'position',sort_order,'stepProgress',json_array(progress,saved_progress),'weight',weight,'stepPlan',json_array(plan_start,plan_end,plan_from,plan_until)) FROM steps
    UNION ALL SELECT 'd/'||task_id||'/'||date,json_object('today',selected) FROM today_selections
    UNION ALL SELECT kind||'/'||id,json_object('purged',1) FROM purged
    UNION ALL SELECT 'e/'||id,json_object('purged',1) FROM focus_purged
    UNION ALL SELECT 'e/'||id,CASE WHEN title=''
        THEN json_object('redacted',json_array(at,seconds,full))
        ELSE json_object('session',json_array(at,title,seconds,full)) END FROM focus_history")?;
    let mut rows = stmt.query([&d.inbox_id])?;
    while let Some(r) = rows.next()? {
        out.insert(r.get(0)?, serde_json::from_str(&r.get::<_, String>(1)?)?);
    }
    Ok(out)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    name: String,
    description: Text,
    color: Text,
    icon: Text,
    position: u32,
    archived: Text,
    created: String,
    deleted: Text,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Task {
    title: String,
    importance: u8,
    notes: String,
    description: String,
    location: (String, Text),
    progress: (u8, Option<u8>, Text),
    schedule: (Text, Text, Text, Text, Text, Text, Text, i64, String),
    previous: Text,
    position: u32,
    created: String,
    deleted: Text,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    parent: String,
    title: String,
    done: u8,
    weight: Option<i64>,
    #[serde(rename = "stepProgress")]
    step_progress: Option<(i64, Option<i64>)>,
    #[serde(rename = "stepPlan")]
    step_plan: Option<(Text, Text, Text, Text)>,
    position: u32,
}
#[derive(Serialize, Deserialize)]
pub struct FocusLog {
    id: String,
    at: String,
    title: String,
    seconds: u32,
    full: bool,
}

fn insert_log(d: &Database, l: &FocusLog, redact_existing: bool) -> AppResult<()> {
    check(
        valid(&l.id)
            && l.seconds > 0
            && l.seconds <= 86400
            && l.title.len() < 65536
            && chrono::NaiveDateTime::parse_from_str(&l.at, "%Y-%m-%dT%H:%M").is_ok(),
    )?;
    // Retrying a local write must never replace a cleared title. A pending
    // anonymous copy can arrive after a successful write lost its response.
    d.conn.execute(
        "INSERT INTO focus_history(id,at,title,seconds,full) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(id) DO UPDATE SET title=''
         WHERE ?6 AND excluded.title='' AND focus_history.title<>''
           AND excluded.at=focus_history.at AND excluded.seconds=focus_history.seconds
           AND excluded.full=focus_history.full",
        params![l.id, l.at, l.title, l.seconds, l.full, redact_existing],
    )?;
    Ok(())
}
#[tauri::command]
pub fn focus_records(
    state: tauri::State<crate::AppState>,
    logs: Vec<FocusLog>,
) -> AppResult<Vec<FocusLog>> {
    let mut db = crate::lock_db(&state)?;
    if !logs.is_empty() {
        db.atomic(|d| {
            for log in &logs {
                insert_log(d, log, true)?;
            }
            Ok(())
        })?;
    }
    let mut q = db.conn.prepare(
        "SELECT id,at,title,seconds,full FROM focus_history ORDER BY at DESC,rowid DESC",
    )?;
    Ok(q.query_map([], |r| {
        Ok(FocusLog {
            id: r.get(0)?,
            at: r.get(1)?,
            title: r.get(2)?,
            seconds: r.get(3)?,
            full: r.get(4)?,
        })
    })?
    .collect::<Result<Vec<_>, _>>()?)
}

// Keys are prefixed so BTreeMap visits lists before tasks and tasks before children.
pub fn apply(d: &Database, key: &str, f: &Fields) -> AppResult<()> {
    let bad = || AppError::Message("无法识别同步记录。".into());
    let (kind, rest) = key.split_once('/').ok_or_else(bad)?;
    let (id, date) = if kind == "d" {
        rest.split_once('/').ok_or_else(bad)?
    } else {
        (rest, "")
    };
    check(valid(id) && id != d.inbox_id)?;
    let now = now_utc();
    match kind {
        "a" => {
            let l: List = serde_json::from_value(serde_json::to_value(f)?)?;
            if let Some(text) = l.description.as_deref() {
                crate::projects::validate_description(text)?;
            }
            check(
                f.len() == 7 + usize::from(l.description.is_some())
                    && f.get("description").is_none_or(Value::is_string)
                    && title(&l.name)
                    && stamp(&l.created)
                    && l.deleted.as_deref().is_none_or(stamp)
                    && l.archived.as_deref().is_none_or(stamp)
                    && l.color.as_deref().is_none_or(|v| {
                        v.len() == 7
                            && v.starts_with('#')
                            && v[1..].bytes().all(|b| b.is_ascii_hexdigit())
                    })
                    && l.icon
                        .as_deref()
                        .is_none_or(|v| v == "list" || v == "project"),
            )?;
            d.conn.execute(
                "INSERT INTO lists(id,name,color,icon,sort_order,archived_at,created_at,updated_at,deleted_at,description)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
                 ON CONFLICT(id) DO UPDATE SET name=?2,color=?3,icon=?4,sort_order=?5,
                   archived_at=?6,updated_at=?8,deleted_at=?9,description=COALESCE(?10,lists.description)",
                params![id,l.name,l.color,l.icon,l.position,l.archived,l.created,now,l.deleted,l.description],
            )?;
        }
        "b" => {
            let t: Task = serde_json::from_value(serde_json::to_value(f)?)?;
            let (start, end, from, until, due, time, alert, advance, rule) = t.schedule;
            let (progress, before, completed) = t.progress;
            let (mut list, mut source) = t.location;
            check(
                f.len() == 11
                    && title(&t.title)
                    && t.importance <= 2
                    && progress <= 100
                    && before.is_none_or(|b| b <= 100)
                    && (progress == 100) == completed.is_some()
                    && completed.as_deref().is_none_or(stamp)
                    && stamp(&t.created)
                    && t.deleted.as_deref().is_none_or(stamp)
                    && source.as_deref().is_none_or(valid)
                    && t.previous.as_deref().is_none_or(valid)
                    && (list == "inbox" || valid(&list))
                    && (-1..=5256000).contains(&advance)
                    && (end.is_none() || start <= end),
            )?;
            schedule::validate(&start, &end, &from, &until, &due, &time, &alert, &rule)?;
            // Offline peers can create or move a task while its former project
            // is being purged. Keep their task even though the FK target is gone.
            let removed_project = |project: &str| {
                d.conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM purged WHERE kind='a' AND id=?1)",
                    [project],
                    |row| row.get::<_, bool>(0),
                )
            };
            if list == "inbox" || removed_project(&list)? {
                list = d.inbox_id.clone();
            }
            if let Some(original) = &source {
                if removed_project(original)? {
                    source = None;
                }
            }
            let reschedule:bool=d.conn.query_row("SELECT NOT EXISTS(SELECT 1 FROM tasks WHERE id=?1 AND remind_at IS ?2 AND (completed_at IS NULL)=?3 AND (deleted_at IS NULL)=?4 AND advance=?5)",
          params![id,alert,completed.is_none(),t.deleted.is_none(),advance],|r|r.get(0))?;
            d.conn.execute("INSERT INTO tasks(id,title,list_id,importance,description,notes,sort_order,progress,progress_before_complete,completed_at,created_at,updated_at,deleted_at,
        plan_start,plan_end,plan_from,plan_until,due_date,due_time,remind_at,advance,repeat_rule,previous_id,removed_from)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24)
        ON CONFLICT(id) DO UPDATE SET title=?2,list_id=?3,importance=?4,description=?5,notes=?6,sort_order=?7,progress=?8,progress_before_complete=?9,completed_at=?10,
        created_at=?11,updated_at=?12,deleted_at=?13,plan_start=?14,plan_end=?15,plan_from=?16,plan_until=?17,due_date=?18,due_time=?19,remind_at=?20,
        advance=?21,repeat_rule=?22,previous_id=?23,removed_from=?24,revision=revision+1",
        params![id,t.title,list,t.importance,t.description,t.notes,t.position,progress,before,completed,t.created,now,t.deleted,start,end,from,until,due,time,alert,advance,rule,t.previous,source])?;
            if reschedule {
                d.sync_reminder(id)?;
            } else {
                d.conn.execute(
                    "UPDATE reminder_jobs SET title=?2 WHERE kind='task:'||?1 AND status='pending'",
                    params![id, t.title],
                )?;
            }
        }
        "c" => {
            let s: Step = serde_json::from_value(serde_json::to_value(f)?)?;
            check(valid(&s.parent) && title(&s.title) && s.done <= 1)?;
            let (progress, saved) = s.step_progress.unwrap_or((s.done as i64 * 100, None));
            let (start, end, from, until) = s.step_plan.unwrap_or_default();
            crate::steps::validate_plan(&start, &end, &from, &until)?;
            check(
                (0..=100).contains(&progress)
                    && saved.is_none_or(|v| (0..100).contains(&v))
                    && s.weight.is_none_or(|v| (1..=100).contains(&v)),
            )?;
            d.conn.execute(
                "INSERT INTO steps(id,task_id,title,done,sort_order,progress,saved_progress,weight,plan_start,plan_end,plan_from,plan_until) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
                ON CONFLICT(id) DO UPDATE SET title=?3,done=?4,sort_order=?5,progress=?6,saved_progress=?7,weight=?8,plan_start=?9,plan_end=?10,plan_from=?11,plan_until=?12",
                params![id, s.parent, s.title, progress==100, s.position,progress,saved,s.weight,start,end,from,until],
            )?;
        }
        "d" => {
            let v = f.get("today").and_then(Value::as_u64).ok_or_else(bad)?;
            check(f.len() == 1 && v <= 1 && day(date))?;
            d.conn.execute("INSERT INTO today_selections(task_id,date,selected) VALUES(?1,?2,?3) ON CONFLICT(task_id,date) DO UPDATE SET selected=?3",params![id,date,v as i64])?;
        }
        "e" => {
            let (at, title, seconds, full): (String, String, u32, u8) = if let Some(v) = f.get("redacted") {
                let (at, seconds, full): (String, u32, u8) = serde_json::from_value(v.clone())?;
                (at, String::new(), seconds, full)
            } else {
                serde_json::from_value(f.get("session").ok_or_else(bad)?.clone())?
            };
            check(f.len() == 1 && full <= 1)?;
            let record = FocusLog { id: id.into(), at, title, seconds, full: full == 1 };
            insert_log(d, &record, f.contains_key("redacted"))?;
            if f.contains_key("redacted") {
                // A session ID may lose its title, never acquire a different
                // timestamp or duration. Reject inconsistent remote metadata.
                check(d.conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM focus_history WHERE id=?1 AND title=''
                     AND at=?2 AND seconds=?3 AND full=?4)",
                    params![id, record.at, seconds, record.full],
                    |r| r.get(0),
                )?)?;
            }
        }
        _ => return Err(bad()),
    }
    Ok(())
}
