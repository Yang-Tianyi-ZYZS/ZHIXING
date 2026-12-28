//! The taskbar counts open deadlines today, independent of the Today selection.
use crate::db::{Database, today_key};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Manager};

// Windows can discard the overlay when a hidden window returns to the taskbar.
// The UI thread only signals the scheduler and never waits for a database lock.
static REFRESH: AtomicBool = AtomicBool::new(true);

pub(crate) fn invalidate() {
    REFRESH.store(true, Ordering::Release);
}

#[derive(Default)]
pub(crate) struct Badge {
    workspace: String,
    date: String,
    changes: u64,
    count: i64,
    displayed: Option<i64>,
}

impl Badge {
    fn read(&mut self, db: &Database, date: String) -> rusqlite::Result<i64> {
        let changes = db.conn.total_changes();
        if self.changes != changes || self.date != date || self.workspace != db.workspace_id {
            self.count = db.conn.query_row(
                "SELECT COUNT(*) FROM tasks t JOIN lists l ON l.id=t.list_id
                 WHERE t.due_date=?1 AND t.completed_at IS NULL AND t.deleted_at IS NULL
                   AND l.deleted_at IS NULL AND l.archived_at IS NULL",
                [&date],
                |row| row.get(0),
            )?;
            self.changes = changes;
            self.date = date;
            self.workspace.clone_from(&db.workspace_id);
        }
        Ok(self.count)
    }

    pub(crate) fn update(&mut self, app: &AppHandle, db: &Mutex<Database>) {
        let count = {
            let Ok(db) = db.try_lock() else { return };
            let Ok(count) = self.read(&db, today_key()) else { return };
            count
        };
        let force = REFRESH.swap(false, Ordering::AcqRel);
        if self.displayed == Some(count) && !force {
            return;
        }
        // Do not hold a database lock when dispatching to the main thread.
        let Some(window) = app.get_webview_window("main") else {
            self.displayed = None;
            return;
        };
        #[cfg(windows)]
        let applied = {
            let icon = taskbar::overlay(count, window.scale_factor().unwrap_or(1.0));
            let rendered = count <= 0 || icon.is_some();
            window.set_overlay_icon(icon).is_ok() && rendered
        };
        #[cfg(not(windows))]
        let applied = window.set_badge_count((count > 0).then_some(count)).is_ok();
        self.displayed = applied.then_some(count);

        #[cfg(windows)]
        if let Some(tray) = app.tray_by_id("main-tray") {
            let lang = crate::system_language();
            let tooltip = match (count, lang.as_str()) {
                (0, _) => crate::tray_title(&lang).to_owned(),
                (1, "en") => "Zhixing · 1 task due today".to_owned(),
                (_, "en") => format!("Zhixing · {count} tasks due today"),
                (_, "ja") => format!("知行 · 本日期限のタスク {count} 件"),
                _ => format!("知行 · 今天到期 {count} 项"),
            };
            let _ = tray.set_tooltip(Some(tooltip));
        }
    }
}

// Windows expects a 16 logical pixel overlay. Render the text as a monochrome
// coverage mask so neither ClearType fringes nor a pixel-grid font get scaled.
#[cfg(windows)]
mod taskbar {
    use windows::{
        Win32::{Foundation::COLORREF, Graphics::Gdi::*},
        core::Owned,
    };

    const WIDTH: usize = 256;
    const HEIGHT: usize = 144;

    fn text_mask(label: &str) -> Option<Vec<u8>> {
        let mut face = LOGFONTW {
            lfHeight: -108,
            lfWeight: FW_BOLD.0 as i32,
            lfQuality: ANTIALIASED_QUALITY,
            lfCharSet: DEFAULT_CHARSET,
            ..Default::default()
        };
        for (dst, c) in face.lfFaceName.iter_mut().zip("Segoe UI".encode_utf16()) {
            *dst = c;
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: WIDTH as i32,
                biHeight: -(HEIGHT as i32), // top-down, 32 bits per pixel, no row padding
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let text: Vec<u16> = label.encode_utf16().collect();
        let mut bits = std::ptr::null_mut();
        // SAFETY: the bitmap owns exactly WIDTH * HEIGHT BGRA pixels. The
        // memory DC is deleted before either selected object can be dropped.
        // Flush GDI before copying the mask out of the still-live bitmap.
        unsafe {
            let bitmap = Owned::new(CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?);
            let font = Owned::new(CreateFontIndirectW(&face));
            if font.is_invalid() || bits.is_null() {
                return None;
            }
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return None;
            }
            bits.write_bytes(0, WIDTH * HEIGHT * 4);
            let drawn = !SelectObject(dc, (*bitmap).into()).is_invalid()
                && !SelectObject(dc, (*font).into()).is_invalid()
                && SetBkColor(dc, COLORREF(0)).0 != u32::MAX
                && SetTextColor(dc, COLORREF(0xffffff)).0 != u32::MAX
                && TextOutW(dc, 0, 0, &text).as_bool()
                && GdiFlush().as_bool();
            let _ = DeleteDC(dc);
            if !drawn {
                return None;
            }
            let bgra = std::slice::from_raw_parts(bits.cast::<u8>(), WIDTH * HEIGHT * 4);
            Some(bgra.chunks_exact(4).map(|p| p[0]).collect())
        }
    }

    pub(super) fn overlay(count: i64, scale: f64) -> Option<tauri::image::Image<'static>> {
        if count <= 0 {
            return None;
        }
        let label = if count > 99 { "99+".to_owned() } else { count.to_string() };
        let mask = text_mask(&label)?;
        // Center the actual ink, not the font's line box or digit side bearings.
        let (mut left, mut right, mut top, mut bottom) = (WIDTH, 0, HEIGHT, 0);
        for (i, &alpha) in mask.iter().enumerate() {
            if alpha != 0 {
                left = left.min(i % WIDTH);
                right = right.max(i % WIDTH + 1);
                top = top.min(i / WIDTH);
                bottom = bottom.max(i / WIDTH + 1);
            }
        }
        if left >= right || top >= bottom {
            return None;
        }
        let (text_height, max_width, half_height, radius) = match label.len() {
            1 => (10.0_f32, 8.0_f32, 8.0, 6.0),
            2 => (8.5, 11.5, 7.25, 4.3),
            _ => (6.5, 12.25, 6.25, 3.8),
        };
        let text_width = (text_height * (right - left) as f32 / (bottom - top) as f32).min(max_width);
        let size = ((16.0 * scale).round() as u32).clamp(16, 64);
        let mut rgba = Vec::with_capacity((size * size * 4) as usize);
        // Sample both the glyphs and the rounded outline at subpixel positions,
        // then resolve once at the taskbar's DPI. The light keyline separates
        // the deep blue tile from both the app icon and a dark taskbar.
        const SAMPLES: u32 = 4;
        let pos = |p: u32| (p as f32 + 0.5) * 16.0 / (size * SAMPLES) as f32 - 8.0;
        for y in 0..size {
            for x in 0..size {
                let mut covered = 0;
                let mut white = 0;
                for j in 0..SAMPLES {
                    let py = pos(y * SAMPLES + j);
                    for i in 0..SAMPLES {
                        let px = pos(x * SAMPLES + i);
                        let dx = px.abs() - (8.0 - radius);
                        let dy = py.abs() - (half_height - radius);
                        let depth = radius - dx.max(0.0).hypot(dy.max(0.0));
                        if depth <= 0.0 {
                            continue;
                        }
                        covered += 1;
                        if depth < 0.8 {
                            white += 235;
                        } else if px.abs() < text_width * 0.5 && py.abs() < text_height * 0.5 {
                            let u = left + ((px / text_width + 0.5) * (right - left) as f32) as usize;
                            let v = top + ((py / text_height + 0.5) * (bottom - top) as f32) as usize;
                            white += u32::from(mask[v * WIDTH + u]);
                        }
                    }
                }
                let blend = |base: u32| (base + (255 - base) * white / (255 * covered.max(1))) as u8;
                let alpha = (255 * covered / (SAMPLES * SAMPLES)) as u8;
                rgba.extend_from_slice(&[blend(22), blend(46), blend(100), alpha]);
            }
        }
        Some(tauri::image::Image::new_owned(rgba, size, size))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_only_unfinished_current_deadlines_and_refreshes_on_date_or_workspace_change() {
        let mut db = Database {
            conn: rusqlite::Connection::open_in_memory().unwrap(),
            workspace_id: "first".into(),
            db_path: Default::default(),
            inbox_id: "1".into(),
            timezone: String::new(),
        };
        db.conn.execute_batch(
            "CREATE TABLE lists(id, deleted_at, archived_at);
             INSERT INTO lists VALUES(1,NULL,NULL),(2,NULL,'archived'),(3,'deleted',NULL);
             CREATE TABLE tasks(list_id,due_date,completed_at,deleted_at);
             INSERT INTO tasks VALUES
              (1,'2026-12-23',NULL,NULL),(1,'2026-12-23',NULL,NULL),
              (1,'2026-12-23','done',NULL),(1,'2026-12-23',NULL,'deleted'),
              (2,'2026-12-23',NULL,NULL),(3,'2026-12-23',NULL,NULL),
              (1,'2026-12-24',NULL,NULL),(1,NULL,NULL,NULL);",
        ).unwrap();
        let mut badge = Badge::default();
        assert_eq!(badge.read(&db, "2026-12-23".into()).unwrap(), 2);
        assert_eq!(badge.read(&db, "2026-12-24".into()).unwrap(), 1);
        db.conn.execute("UPDATE tasks SET completed_at='done'", []).unwrap();
        assert_eq!(badge.read(&db, "2026-12-24".into()).unwrap(), 0);
        db.workspace_id = "second".into();
        badge.read(&db, "2026-12-24".into()).unwrap();
        assert_eq!(badge.workspace, "second");
    }

    #[cfg(windows)]
    #[test]
    fn overlay_clears_at_zero_and_uses_a_distinct_overflow_label() {
        assert!(taskbar::overlay(0, 1.0).is_none());
        let pixels = |n| taskbar::overlay(n, 1.0).unwrap().rgba().to_vec();
        assert_ne!(pixels(1), pixels(11));
        assert_ne!(pixels(99), pixels(100));
        assert_eq!(pixels(100), pixels(i64::MAX));
    }

    #[cfg(windows)]
    #[test]
    fn overlay_centers_antialiased_digits_at_common_dpi_scales() {
        for (scale, side) in [(1.0, 16), (1.25, 20), (1.5, 24), (2.0, 32), (4.0, 64)] {
            for n in [1, 8, 11, 42, 99, 100] {
                let image = taskbar::overlay(n, scale).unwrap();
                let pixels = image.rgba();
                assert_eq!(pixels.len(), side * side * 4);
                assert_eq!(pixels[3], 0);
                assert!(pixels.chunks_exact(4).any(|p| (1..255).contains(&p[3])));
                let ink = pixels.chunks_exact(4).enumerate().filter(|(i, _)| {
                    let center = side / 5..side - side / 5;
                    center.contains(&(i % side)) && center.contains(&(i / side))
                });
                assert!(ink.clone().any(|(_, p)| p[0] > 165 && p[3] == 255));
                assert!(ink.clone().any(|(_, p)| (32..245).contains(&p[0]) && p[3] == 255));
            }
        }
    }
}
