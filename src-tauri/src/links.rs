//! `notewell://` links: `new`, `checklist`, `search` (iPhone widgets / quick actions) and `save?url=…&title=…`
//! (iPhone share sheet, the "Save to Notewell" bookmark button on the computer). A link may arrive before the page
//! is ready (it can be what started the app), so it waits here until the page takes it (`pending_urls`); a page
//! that's already running is told straight away (event "notewell-open-url") and then takes it the same way.

use std::sync::Mutex;
use tauri::{Emitter, Manager};

#[derive(Default)]
pub struct PendingUrls(pub Mutex<Vec<String>>);

#[tauri::command]
pub fn pending_urls(state: tauri::State<'_, PendingUrls>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

/// Only Notewell's own links, nothing else from the command line.
pub fn notewell_links<I: IntoIterator<Item = String>>(items: I) -> Vec<String> {
    items.into_iter().filter(|a| a.to_ascii_lowercase().starts_with("notewell://")).collect()
}

pub fn open_urls(app: &tauri::AppHandle, urls: Vec<String>) {
    let urls = notewell_links(urls);
    if urls.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<PendingUrls>() {
        state.0.lock().unwrap().extend(urls.iter().cloned());
    }
    let _ = app.emit("notewell-open-url", urls);
}

#[cfg(test)]
mod tests {
    #[test]
    fn keeps_only_notewell_links() {
        let args = ["C:\\Notewell.exe", "notewell://save?url=https%3A%2F%2Fexample.com", "--flag"].map(String::from);
        assert_eq!(super::notewell_links(args), vec!["notewell://save?url=https%3A%2F%2Fexample.com".to_string()]);
    }
}
