use crate::{
    AppState,
    db::Database,
    error::{AppError, AppResult},
    lock_db,
    m1::{StepItem, TaskDetail, TaskPatch},
};
use rusqlite::params;
use serde::Deserialize;
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewStep {
    title: String,
    weight: Option<i64>,
    plan_start: Option<String>,
    plan_end: Option<String>,
    plan_from: Option<String>,
    plan_until: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StepWeight {
    id: String,
    // Require both keys. Only an explicit JSON null means automatic allocation.
    #[serde(deserialize_with = "Option::deserialize")]
    before: Option<i64>,
    #[serde(deserialize_with = "Option::deserialize")]
    weight: Option<i64>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StepPatch {
    pub title: Option<String>,
    pub progress: Option<i64>,
    pub weight: Option<i64>,
    pub weights: Option<Vec<StepWeight>>,
    pub plan_start: Option<String>,
    pub plan_end: Option<String>,
    pub plan_from: Option<String>,
    pub plan_until: Option<String>,
}
const SELECT: &str = "SELECT id,title,progress,sort_order,weight,plan_start,plan_end,plan_from,plan_until,task_id FROM steps";
fn row(r: &rusqlite::Row) -> rusqlite::Result<StepItem> {
    let progress = r.get(2)?;
    Ok(StepItem {
        id: r.get(0)?,
        title: r.get(1)?,
        done: progress == 100,
        progress,
        sort_order: r.get(3)?,
        weight: r.get(4)?,
        plan_start: r.get(5)?,
        plan_end: r.get(6)?,
        plan_from: r.get(7)?,
        plan_until: r.get(8)?,
    })
}
fn nonempty(v: Option<String>) -> Option<String> {
    v.filter(|s| !s.is_empty())
}
fn invalid(msg: &str) -> AppError {
    AppError::Message(msg.into())
}
pub(crate) fn validated_title(title: &str) -> AppResult<&str> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 300 {
        return Err(invalid("步骤名称需为 1–300 个字符。"));
    }
    Ok(title)
}
pub fn validate_plan(
    start: &Option<String>,
    end: &Option<String>,
    from: &Option<String>,
    until: &Option<String>,
) -> AppResult<()> {
    if start.is_none() != end.is_none()
        || end < start
        || (start.is_none() && (from.is_some() || until.is_some()))
        || (from.is_none() && until.is_some())
        // The shared same-day comparison relies on canonical HH:MM times.
        || [from, until].into_iter().flatten().any(|time| {
            time.len() != 5 || time.as_bytes()[2] != b':'
        })
    {
        return Err(invalid("请检查步骤的起止时间。"));
    }
    crate::schedule::validate(start, end, from, until, &None, &None, &None, "")
}

fn validate_weights(weights: impl Iterator<Item = Option<i64>>) -> AppResult<()> {
    let mut sum = 0;
    let mut automatic = false;
    for value in weights {
        match value {
            Some(weight @ 1..=100) => sum += weight,
            Some(_) => return Err(invalid("占比应为 1 至 100 的整数")),
            None => automatic = true,
        }
    }
    if (!automatic && sum != 100) || (automatic && sum >= 100) {
        return Err(invalid("占比合计应为 100%，请为自动分配的步骤留出余量。"));
    }
    Ok(())
}

// Integer shares avoid rounding differences across computers. In case two offline
// changes over-allocate the total, temporarily normalize the relative weights.
fn percent(items: &[StepItem]) -> i64 {
    if items.iter().all(|s| s.done) {
        return 100;
    }
    let count = items.len() as i64;
    let assigned = items.iter().filter_map(|s| s.weight).sum::<i64>();
    let automatic = items.iter().filter(|s| s.weight.is_none()).count() as i64;
    let share = |w: Option<i64>| {
        if automatic == 0 {
            w.unwrap_or(1)
        } else if assigned >= 100 {
            w.map_or(assigned, |n| n * (count - automatic))
        } else {
            w.map_or(100 - assigned, |n| n * automatic)
        }
    };
    let denominator = items.iter().map(|s| share(s.weight)).sum::<i64>().max(1);
    let total = items
        .iter()
        .map(|s| share(s.weight) * s.progress)
        .sum::<i64>();
    ((total + denominator / 2) / denominator).min(99)
}

impl Database {
    pub fn create_task_with_steps(
        &mut self,
        title: &str,
        list_id: Option<&str>,
        in_today: bool,
        patch: Option<TaskPatch>,
        steps: Vec<NewStep>,
    ) -> AppResult<TaskDetail> {
        self.atomic(|db| {
            let task = db.create_task_in_list(title, list_id, in_today)?;
            let has_steps = !steps.is_empty();
            if has_steps {
                validate_weights(steps.iter().map(|s| s.weight))?;
                let mut insert = db.conn.prepare(
                    "INSERT INTO steps (id, task_id, title, done, sort_order, weight,
                                        plan_start, plan_end, plan_from, plan_until)
                     VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, ?7, ?8, ?9)",
                )?;
                for (i, step) in steps.into_iter().enumerate() {
                    let title = validated_title(&step.title)?;
                    let start = nonempty(step.plan_start);
                    let end = nonempty(step.plan_end).or_else(|| start.clone());
                    let from = nonempty(step.plan_from);
                    let until = nonempty(step.plan_until);
                    validate_plan(&start, &end, &from, &until)?;
                    insert.execute(params![
                        Uuid::new_v4().to_string(), task.id, title, i as i64 + 1,
                        step.weight, start, end, from, until
                    ])?;
                }
            }
            // Apply progress after inserting all steps so an initial completion
            // also covers the steps and any successor receives the full set.
            match patch {
                Some(p) => db.patch_task(&task.id, p),
                None if has_steps => db.get_task(&task.id),
                None => Ok(task),
            }
        })
    }

    pub fn migrate_steps(&self) -> AppResult<()> {
        let legacy = !self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('steps') WHERE name='progress')",
            [],
            |r| r.get::<_, bool>(0),
        )?;
        if legacy {
            self.conn.execute_batch("ALTER TABLE steps ADD COLUMN progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100);
             ALTER TABLE steps ADD COLUMN saved_progress INTEGER;
             ALTER TABLE steps ADD COLUMN weight INTEGER CHECK(weight BETWEEN 1 AND 100);
             ALTER TABLE steps ADD COLUMN plan_start TEXT;
             ALTER TABLE steps ADD COLUMN plan_end TEXT;
             ALTER TABLE steps ADD COLUMN plan_from TEXT;
             ALTER TABLE steps ADD COLUMN plan_until TEXT;
             UPDATE steps SET progress=CASE WHEN done=1 THEN 100
                WHEN (SELECT progress FROM tasks WHERE id=steps.task_id)=100 THEN 100
                WHEN NOT EXISTS(SELECT 1 FROM steps s WHERE s.task_id=steps.task_id AND s.done=1)
                THEN (SELECT progress FROM tasks WHERE id=steps.task_id) ELSE 0 END;
             UPDATE steps SET done=(progress=100);")?;
        }
        self.conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_step_task ON steps(task_id,sort_order)",
        )?;
        Ok(())
    }
    fn steps_by_task(
        &self,
        ids_sql: &str,
        args: impl rusqlite::Params,
    ) -> AppResult<HashMap<String, Vec<StepItem>>> {
        let mut q = self.conn.prepare(&format!(
            "{SELECT} WHERE task_id IN ({ids_sql}) ORDER BY task_id,sort_order,id"
        ))?;
        let mut rows = q.query(args)?;
        let mut out = HashMap::<String, Vec<StepItem>>::new();
        while let Some(r) = rows.next()? {
            out.entry(r.get(9)?).or_default().push(row(r)?);
        }
        Ok(out)
    }

    pub fn project_steps(&self, list_id: &str) -> AppResult<HashMap<String, Vec<StepItem>>> {
        self.steps_by_task(
            "SELECT t.id FROM tasks t JOIN lists l ON l.id=t.list_id
             WHERE t.list_id=?1 AND t.deleted_at IS NULL AND l.deleted_at IS NULL",
            [list_id],
        )
    }

    // A narrow query should never materialize every other project's steps.
    // Bound parameter counts and the size of the temporary grouping map.
    #[cfg(test)]
    pub fn load_task_steps(&self, tasks: &mut [crate::m1::TaskRow]) -> AppResult<()> {
        for chunk in tasks.chunks_mut(500) {
            let placeholders = vec!["?"; chunk.len()].join(",");
            let mut groups = self.steps_by_task(
                &placeholders,
                rusqlite::params_from_iter(chunk.iter().map(|t| t.id.as_str())),
            )?;
            for task in chunk {
                task.steps = groups.remove(&task.id).unwrap_or_default();
            }
        }
        Ok(())
    }

    pub fn list_steps(&self, task: &str) -> AppResult<Vec<StepItem>> {
        let mut q = self
            .conn
            .prepare(&format!("{SELECT} WHERE task_id=?1 ORDER BY sort_order,id"))?;
        Ok(q.query_map([task], row)?.collect::<Result<Vec<_>, _>>()?)
    }
    pub fn set_all_steps(&self, task: &str, n: i64) -> AppResult<()> {
        if !(0..=100).contains(&n) {
            return Err(invalid("进度应为 0 至 100 的整数"));
        }
        if n == 100 {
            self.conn.execute("UPDATE steps SET saved_progress=NULL WHERE task_id=?1 AND progress=100 AND EXISTS(SELECT 1 FROM steps WHERE task_id=?1 AND progress<100)",[task])?;
        }
        self.conn.execute("UPDATE steps SET saved_progress=CASE WHEN ?2=100 THEN progress END,progress=?2,done=(?2=100) WHERE task_id=?1 AND progress!=?2",params![task,n])?;
        Ok(())
    }
    pub fn reopen_steps(&mut self, task: &str) -> AppResult<TaskDetail> {
        self.atomic(|d|{
            d.conn.execute("UPDATE steps SET progress=coalesce(saved_progress,0),done=0,saved_progress=NULL WHERE task_id=?1 AND progress=100 AND (saved_progress IS NOT NULL OR NOT EXISTS(SELECT 1 FROM steps WHERE task_id=?1 AND saved_progress IS NOT NULL))",[task])?;
            d.roll_up(task)?;d.get_task(task)
        })
    }
    pub fn roll_up(&mut self, task: &str) -> AppResult<()> {
        let items = self.list_steps(task)?;
        if items.is_empty() {
            return Ok(());
        }
        let progress = percent(&items);
        let (old, deleted): (i64, bool) = self.conn.query_row(
            "SELECT progress,deleted_at IS NOT NULL FROM tasks WHERE id=?1",
            [task],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if progress != old && !deleted {
            self.patch_inner(
                task,
                TaskPatch {
                    progress: Some(progress),
                    ..Default::default()
                },
            )?;
        }
        Ok(())
    }
    pub fn toggle_step(&mut self, id: &str) -> AppResult<TaskDetail> {
        let n:i64=self.conn.query_row("SELECT CASE WHEN progress=100 THEN coalesce(saved_progress,0) ELSE 100 END FROM steps WHERE id=?1",[id],|r|r.get(0))?;
        self.update_step(
            id,
            StepPatch {
                progress: Some(n),
                ..Default::default()
            },
        )
    }

    // Called within update_step's savepoint. Compare the full set, including
    // automatic steps, before changing anything. A stale draft cannot undo
    // another device's weight changes or accidentally include a new step.
    fn apply_weights(&self, task: &str, edits: &[StepWeight]) -> AppResult<()> {
        let current = self.list_steps(task)?;
        if current.len() != edits.len()
            || current.iter().zip(edits).any(|(s, edit)| {
                s.id != edit.id || s.weight != edit.before
            })
        {
            return Err(invalid("步骤或占比已变化，请重新调整。"));
        }
        validate_weights(edits.iter().map(|e| e.weight))?;
        let mut write = self.conn.prepare(
            "UPDATE steps SET weight=?1 WHERE id=?2 AND task_id=?3",
        )?;
        for edit in edits.iter().filter(|e| e.before != e.weight) {
            write.execute(params![edit.weight, edit.id, task])?;
        }
        Ok(())
    }

    pub fn update_step(&mut self, id: &str, p: StepPatch) -> AppResult<TaskDetail> {
        self.atomic(|d|{
            let (task,s):(String,StepItem)=d.conn.query_row(&format!("{SELECT} WHERE id=?1"),[id],|r|Ok((r.get(9)?,row(r)?)))?;
            if let Some(edits) = &p.weights {
                if p.weight.is_some() || p.progress.is_some() || p.title.is_some()
                    || p.plan_start.is_some() || p.plan_end.is_some()
                    || p.plan_from.is_some() || p.plan_until.is_some()
                {
                    return Err(invalid("步骤或占比已变化，请重新调整。"));
                }
                d.apply_weights(&task, edits)?;
                d.roll_up(&task)?;
                return d.get_task(&task);
            }
            // 0.5 accepted long names. Keep those steps usable until renamed.
            let title=match p.title.as_deref() {
                Some(value) => validated_title(value)?,
                None => &s.title,
            };
            let n=p.progress.unwrap_or(s.progress);
            if !(0..=100).contains(&n){return Err(invalid("进度应为 0 至 100 的整数"))}
            let weight=p.weight.or(s.weight).filter(|v|*v!=0);
            if weight.is_some_and(|w|!(1..=100).contains(&w)){return Err(invalid("占比应为 1 至 100 的整数"))}
            let start = nonempty(p.plan_start.or(s.plan_start));
            // Also clear the dependent fields for older clients that send
            // only empty dates, so no clock time can reappear on rescheduling.
            let (end, from, until) = if start.is_some() {
                let end = nonempty(p.plan_end.or(s.plan_end)).or_else(|| start.clone());
                let from = nonempty(p.plan_from.or(s.plan_from));
                let until = nonempty(p.plan_until.or(s.plan_until)).filter(|_| from.is_some());
                (end, from, until)
            } else {
                (None, None, None)
            };
            validate_plan(&start,&end,&from,&until)?;
            d.conn.execute("UPDATE steps SET title=?2,weight=?3,plan_start=?4,plan_end=?5,plan_from=?6,plan_until=?7,
                saved_progress=CASE WHEN progress=?8 THEN saved_progress WHEN ?8=100 THEN progress END,
                progress=?8,done=(?8=100) WHERE id=?1",params![id,title,weight,start,end,from,until,n])?;
            if p.weight.is_some() && weight != s.weight {
                validate_weights(d.list_steps(&task)?.iter().map(|i| i.weight))?;
            }
            d.roll_up(&task)?;
            d.get_task(&task)
        })
    }
}
#[tauri::command]
pub fn edit_step(
    app: tauri::AppHandle,
    state: tauri::State<AppState>,
    step_id: String,
    patch: StepPatch,
) -> AppResult<TaskDetail> {
    let mut db = lock_db(&state)?;
    crate::edit_with_feedback(&app, &mut db, &step_id, true, |d| d.update_step(&step_id, patch))
}
