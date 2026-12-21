//! Reminders as system notifications (Windows / Mac), also while Notewell is hidden in the tray / menu bar.
//! The page sends the list of upcoming reminders whenever it changes; a small thread here watches the clock,
//! because a hidden page's timers are slowed down or paused. (iPhone: ReminderAlerts in the Swift plugin.)

use std::{
    collections::HashSet,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_notification::NotificationExt;

#[derive(serde::Deserialize, Clone)]
pub struct Reminder {
    id: String,
    title: String,
    /// When, in milliseconds since 1970.
    at: u64,
}

pub struct Reminders {
    /// Reminders from before Notewell started aren't announced again; the app shows those as due.
    since: u64,
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    list: Vec<Reminder>,
    sent: HashSet<(String, u64)>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Default for Reminders {
    fn default() -> Self {
        Self { since: now_ms(), inner: Mutex::default() }
    }
}

impl Reminders {
    /// Reminders that came due and weren't announced yet; each is returned once.
    fn take_due(&self, now: u64) -> Vec<Reminder> {
        let mut inner = self.inner.lock().unwrap();
        let due: Vec<Reminder> = inner
            .list
            .iter()
            .filter(|r| r.at > self.since && r.at <= now && !inner.sent.contains(&(r.id.clone(), r.at)))
            .cloned()
            .collect();
        for r in &due {
            inner.sent.insert((r.id.clone(), r.at));
        }
        due
    }
}

#[tauri::command]
pub fn set_reminders(state: State<'_, Reminders>, list: Vec<Reminder>) {
    state.inner.lock().unwrap().list = list;
}

pub fn watch(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(10));
        let due = app.state::<Reminders>().take_due(now_ms());
        // Looking at Notewell right now: it shows its own notice.
        let watching = app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
        if watching {
            continue;
        }
        for r in due {
            if let Err(e) = app.notification().builder().title("Reminder").body(&r.title).show() {
                eprintln!("Couldn't show a reminder: {e}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn announces_each_reminder_once() {
        let r = |id: &str, at| Reminder { id: id.into(), title: id.into(), at };
        let s = Reminders { since: 100, inner: Mutex::default() };
        s.inner.lock().unwrap().list = vec![r("before-start", 90), r("a", 150), r("later", 900)];
        let ids = |v: Vec<Reminder>| v.into_iter().map(|r| r.id).collect::<Vec<_>>();
        assert!(s.take_due(120).is_empty());
        assert_eq!(ids(s.take_due(160)), ["a"]);
        assert!(s.take_due(170).is_empty());
        // Moved to a new time: announced again then.
        s.inner.lock().unwrap().list = vec![r("a", 200)];
        assert_eq!(ids(s.take_due(210)), ["a"]);
    }
}
