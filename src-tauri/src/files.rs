//! Files next to the notes file, in Notewell's data folder:
//!   images/<id>.dataurl     pictures in notes (+ images/pending.json: pictures not yet uploaded to Dropbox)
//!   backups/notewell-YYYY-MM-DD.json   one copy of the notes per day, the last 14 days
//!
//! Pictures used to live in the web view's own storage, which Windows/macOS may clear; as normal files
//! they're as safe as the notes themselves.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::SystemTime,
};
use tauri::{AppHandle, Manager};

const BACKUP_DAYS: usize = 14;

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn images_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("images");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Only plain file names (ids), never paths.
fn safe_name(name: &str) -> Result<&str, String> {
    let ok = !name.is_empty() && name.len() <= 128 && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) && !name.starts_with('.');
    if ok {
        Ok(name)
    } else {
        Err("invalid file name".into())
    }
}

/// Writes a file and waits until it's really on the disk: renaming a file whose contents are still in memory can
/// leave an empty file after a power cut.
pub fn write_synced(path: &Path, contents: &str) -> Result<(), String> {
    let mut f = fs::File::create(path).map_err(|e| e.to_string())?;
    f.write_all(contents.as_bytes()).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())
}

/// Writes atomically (temp file + rename), so a crash never leaves half a file.
fn write_atomic(path: &PathBuf, contents: &str) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    write_synced(&tmp, contents)?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn image_file_read(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let path = images_dir(&app)?.join(safe_name(&name)?);
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn image_file_write(app: AppHandle, name: String, contents: String) -> Result<(), String> {
    let path = images_dir(&app)?.join(safe_name(&name)?);
    write_atomic(&path, &contents)
}

/// File names in the images folder (to find pictures no note uses any more).
#[tauri::command]
pub fn image_file_list(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = fs::read_dir(images_dir(&app)?).map_err(|e| e.to_string())?;
    Ok(dir.filter_map(|e| e.ok()?.file_name().into_string().ok()).collect())
}

#[tauri::command]
pub fn image_file_delete(app: AppHandle, name: String) -> Result<(), String> {
    let path = images_dir(&app)?.join(safe_name(&name)?);
    match fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

// ---- Loading the notes ----

#[derive(serde::Serialize)]
pub struct Loaded {
    pub data: Option<String>,
    /// What to tell the user when a backup was used.
    pub notice: Option<String>,
}

/// Is this a complete notes file? (IgnoredAny: checks the whole text without a nesting limit.)
fn readable(text: &str) -> bool {
    #[derive(serde::Deserialize)]
    struct Probe {
        #[allow(dead_code)]
        notes: Vec<serde::de::IgnoredAny>,
    }
    serde_json::from_str::<Probe>(text).is_ok()
}

/// Reads the notes file. When it's damaged (or missing while its .bak is there) it's kept as
/// "notewell-data.damaged-<seconds>.json" and the previous version (.bak) or the newest readable daily backup is
/// used. Without this the app opened empty and saved that over the file.
pub fn load_notes(path: &Path, backups: &Path) -> Result<Loaded, String> {
    let bak = path.with_extension("json.bak");
    if path.exists() {
        // Can't be opened (locked, no permission) isn't "damaged": report it and touch nothing.
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        if let Ok(text) = String::from_utf8(bytes) {
            if readable(&text) {
                return Ok(Loaded { data: Some(text), notice: None });
            }
        }
        let secs = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        fs::rename(path, path.with_file_name(format!("notewell-data.damaged-{secs}.json"))).map_err(|e| e.to_string())?;
    } else if !bak.exists() {
        return Ok(Loaded { data: None, notice: None }); // first launch
    }
    let mut candidates = vec![(bak, "the previous save".to_string())];
    let mut daily: Vec<PathBuf> = fs::read_dir(backups)
        .map(|it| it.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect())
        .unwrap_or_default();
    daily.sort();
    for p in daily.into_iter().rev() {
        let day = p.file_stem().and_then(|s| s.to_str()).unwrap_or("").trim_start_matches("notewell-").to_string();
        candidates.push((p, format!("the backup of {day}")));
    }
    for (p, what) in candidates {
        if let Ok(text) = fs::read_to_string(&p) {
            if readable(&text) {
                return Ok(Loaded { data: Some(text), notice: Some(format!("Your notes file was damaged, so Notewell opened {what}.")) });
            }
        }
    }
    Ok(Loaded { data: None, notice: Some("Your notes file was damaged and there was no backup. The damaged file was kept.".into()) })
}

// ---- Daily backups ----

/// Today's date (UTC) as YYYY-MM-DD, without extra dependencies.
fn today() -> String {
    let days = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0) as i64;
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

pub fn backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// After a save: the first save of each day also becomes that day's backup; only the newest
/// BACKUP_DAYS are kept. Never fails the save itself.
pub fn daily_backup(app: &AppHandle, contents: &str) {
    let Ok(dir) = backups_dir(app) else { return };
    let path = dir.join(format!("notewell-{}.json", today()));
    if !path.exists() {
        let _ = write_atomic(&path, contents);
    }
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .map(|it| {
            it.filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("notewell-") && n.ends_with(".json")))
                .collect()
        })
        .unwrap_or_default();
    files.sort(); // names sort by date
    if files.len() > BACKUP_DAYS {
        for old in &files[..files.len() - BACKUP_DAYS] {
            let _ = fs::remove_file(old);
        }
    }
}

/// Path of the backups folder (Settings → "Show daily backups" opens it).
#[tauri::command]
pub fn backups_folder(app: AppHandle) -> Result<String, String> {
    Ok(backups_dir(&app)?.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    #[test]
    fn today_is_a_date() {
        let t = super::today();
        assert_eq!(t.len(), 10);
        assert!(t.starts_with("20"));
        assert_eq!(&t[4..5], "-");
    }

    #[test]
    fn damaged_notes_file_falls_back_to_a_backup() {
        use std::fs;
        let dir = std::env::temp_dir().join(format!("nw-load-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let backups = dir.join("backups");
        fs::create_dir_all(&backups).unwrap();
        let path = dir.join("notewell-data.json");
        // First launch: nothing there.
        let r = super::load_notes(&path, &backups).unwrap();
        assert!(r.data.is_none() && r.notice.is_none());
        // Healthy, also when nested deeper than serde_json's usual limit.
        let deep = format!(r#"{{"notes":[{}{}]}}"#, "[".repeat(400), "]".repeat(400));
        fs::write(&path, &deep).unwrap();
        assert_eq!(super::load_notes(&path, &backups).unwrap().data.unwrap(), deep);
        // Empty file (power cut) and a damaged .bak: the newest readable daily backup.
        fs::write(&path, "").unwrap();
        fs::write(dir.join("notewell-data.json.bak"), r#"{"notes":[1,"#).unwrap();
        fs::write(backups.join("notewell-2026-12-19.json"), r#"{"notes":[19]}"#).unwrap();
        fs::write(backups.join("notewell-2026-12-20.json"), r#"{"notes":[20]}"#).unwrap();
        fs::write(backups.join("notewell-2026-12-21.json"), "").unwrap();
        let r = super::load_notes(&path, &backups).unwrap();
        assert_eq!(r.data.as_deref(), Some(r#"{"notes":[20]}"#));
        assert!(r.notice.unwrap().contains("2026-12-20"));
        assert!(!path.exists());
        assert!(fs::read_dir(&dir).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().contains("damaged-")));
        // A good .bak wins.
        fs::write(&path, "x").unwrap();
        fs::write(dir.join("notewell-data.json.bak"), r#"{"notes":[7]}"#).unwrap();
        assert_eq!(super::load_notes(&path, &backups).unwrap().data.as_deref(), Some(r#"{"notes":[7]}"#));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_paths() {
        assert!(super::safe_name("../x").is_err());
        assert!(super::safe_name("a/b").is_err());
        assert!(super::safe_name("abc123.dataurl").is_ok());
        assert!(super::safe_name("pending.json").is_ok());
    }
}
