use super::*;
use serde_json::json;

pub(crate) fn sample() -> Vec<Calendar> {
    serde_json::from_value(json!([
        {
            "id": Uuid::new_v4(), "name": "私人纪念日", "color": "#Ab1200", "visible": false,
            "events": [
                {"id": Uuid::new_v4(), "date": "2026-02-17", "name": "家宴", "kind": "anniversary", "repeat": "lunar"},
                {"id": Uuid::new_v4(), "date": "2028-02-29", "name": "生日", "kind": "event", "repeat": "yearly"}
            ]
        },
        {
            "id": Uuid::new_v4(), "name": "工作安排", "color": "#123abc", "visible": true,
            "events": [
                {"id": Uuid::new_v4(), "date": "2027-05-01", "name": "休息", "kind": "holiday", "repeat": "none"},
                {"id": Uuid::new_v4(), "date": "2027-05-08", "name": "补班", "kind": "work", "repeat": "none"}
            ]
        }
    ]))
    .unwrap()
}

#[test]
fn rejects_invalid_days_names_ids_and_colors() {
    let good = sample();
    assert!(validate(&good).is_ok());
    let invalid = |change: fn(&mut Calendar)| {
        let mut calendars = good.clone();
        change(&mut calendars[1]);
        assert!(validate(&calendars).is_err());
    };
    invalid(|c| c.name = "  ".into());
    invalid(|c| c.name = "日".repeat(61));
    invalid(|c| c.events[0].name = "日".repeat(121));
    invalid(|c| c.id = Uuid::nil());
    invalid(|c| c.events[1].id = c.events[0].id);
    invalid(|c| c.color = "#a123fg".into());
    invalid(|c| c.events[0].date = "2027-02-29".into());
    invalid(|c| c.events[0].date = "2027-2-01".into());
    assert!(validate(&[good[0].clone(), good[0].clone()]).is_err());
    for key in ["repeat", "kind", "id"] {
        let mut item = serde_json::to_value(&good[0]).unwrap();
        item["events"][0][key] = json!("invalid");
        assert!(serde_json::from_value::<Calendar>(item).is_err());
    }
}

#[test]
fn calendar_dates_match_the_bundled_lunar_and_gregorian_ranges() {
    let mut items = sample();
    for day in ["1901-02-19", "2101-01-28"] {
        items[0].events[0].date = day.into();
        assert!(validate(&items).is_ok());
    }
    for day in ["1901-02-18", "2101-01-29"] {
        items[0].events[0].date = day.into();
        assert!(validate(&items).is_err());
    }
    items[0].events[0].repeat = Repeat::Yearly;
    for day in ["1000-01-01", "9999-12-31"] {
        items[0].events[0].date = day.into();
        assert!(validate(&items).is_ok());
    }
    items[0].events[0].date = "0999-12-31".into();
    assert!(validate(&items).is_err());
}

#[test]
fn limits_apply_to_the_whole_calendar_collection() {
    let mut items = sample();
    items[0].name = "日".repeat(60);
    items[0].events[0].name = "日".repeat(120);
    while items.len() < 64 {
        let mut calendar = items[0].clone();
        calendar.id = Uuid::new_v4();
        calendar.events.clear();
        items.push(calendar);
    }
    assert!(validate(&items).is_ok());
    let mut extra = items[63].clone();
    extra.id = Uuid::new_v4();
    items.push(extra);
    assert!(validate(&items).is_err());
    items.pop();
    let mut event = items[1].events[0].clone();
    for n in 1..=9_996 {
        event.id = Uuid::from_u128(n);
        items[2].events.push(event.clone());
    }
    assert!(validate(&items).is_ok());
    items[3].events.push(event);
    assert!(validate(&items).is_err());
}

#[test]
fn export_checks_both_the_suggestion_and_the_selected_extension() {
    for name in ["file.txt", "a.csv.exe", "../a.csv", r"C:\a.ics", "b.xlsx:extra.csv", "a.ics\0"] {
        assert!(export_extension(name).is_err());
    }
    assert_eq!(export_extension("日历.XLSX").unwrap(), "xlsx");
    assert_eq!(export_extension("日历.csv").unwrap(), "csv");
    assert_eq!(export_extension("日历.ics").unwrap(), "ics");
    let dir = std::env::temp_dir().join(format!("zhixing-calendar-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let file = dir.join("模拟导出.csv");
    write_export(&file, "csv", b"initial").unwrap();
    assert!(write_export(&file, "xlsx", b"wrong").is_err());
    assert_eq!(fs::read(&file).unwrap(), b"initial");
    write_export(&file, "csv", b"updated").unwrap();
    assert_eq!(fs::read(&file).unwrap(), b"updated");
    fs::remove_file(file).unwrap();
    fs::remove_dir(dir).unwrap();
}
