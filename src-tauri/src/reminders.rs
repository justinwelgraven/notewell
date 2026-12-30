//! Reminders as system notifications (Windows / Mac), also while Notewell is hidden in the tray / menu bar.
//! The page sends the list of upcoming reminders whenever it changes; a small thread here watches the clock,
//! because a hidden page's timers are slowed down or paused. Without upcoming reminders it sleeps (energy). (iPhone: ReminderAlerts in the Swift plugin.)

use std::{
    collections::HashSet,
    sync::{Condvar, Mutex},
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
    /// Wakes the thread when the list changes.
    changed: Condvar,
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
        Self { since: now_ms(), inner: Mutex::default(), changed: Condvar::new() }
    }
}

/// Never sleep longer than this while a reminder is coming: the wait stands still while the computer sleeps.
const MAX_WAIT_MS: u64 = 30_000;

impl Reminders {
    /// How long until there's something to do; None = no reminder is coming.
    fn wait_ms(&self, inner: &Inner, now: u64) -> Option<u64> {
        let coming = inner.list.iter().filter(|r| r.at > self.since && !inner.sent.contains(&(r.id.clone(), r.at)));
        coming.map(|r| r.at.saturating_sub(now).min(MAX_WAIT_MS)).min()
    }

    /// Sleeps until a reminder may be due; without any, until the list changes.
    fn wait(&self) {
        let mut inner = self.inner.lock().unwrap();
        loop {
            match self.wait_ms(&inner, now_ms()) {
                Some(0) => return,
                Some(ms) => inner = self.changed.wait_timeout(inner, Duration::from_millis(ms)).unwrap().0,
                None => inner = self.changed.wait(inner).unwrap(),
            }
        }
    }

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
    state.changed.notify_all();
}

pub fn watch(app: AppHandle) {
    std::thread::spawn(move || loop {
        let state = app.state::<Reminders>();
        state.wait();
        let due = state.take_due(now_ms());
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
        let s = Reminders { since: 100, ..Default::default() };
        s.inner.lock().unwrap().list = vec![r("before-start", 90), r("a", 150), r("later", 900)];
        let ids = |v: Vec<Reminder>| v.into_iter().map(|r| r.id).collect::<Vec<_>>();
        assert!(s.take_due(120).is_empty());
        assert_eq!(ids(s.take_due(160)), ["a"]);
        assert!(s.take_due(170).is_empty());
        // Moved to a new time: announced again then.
        s.inner.lock().unwrap().list = vec![r("a", 200)];
        assert_eq!(ids(s.take_due(210)), ["a"]);
    }

    #[test]
    fn sleeps_without_upcoming_reminders() {
        let s = Reminders { since: 100, ..Default::default() };
        let wait = |now| s.wait_ms(&s.inner.lock().unwrap(), now);
        assert_eq!(wait(120), None);
        s.inner.lock().unwrap().list = vec![
            Reminder { id: "old".into(), title: String::new(), at: 90 },
            Reminder { id: "a".into(), title: String::new(), at: 100_000 },
        ];
        assert_eq!(wait(120), Some(MAX_WAIT_MS));
        assert_eq!(wait(99_000), Some(1000));
        assert_eq!(wait(100_500), Some(0));
        s.take_due(100_500);
        assert_eq!(wait(100_500), None);
    }

    #[test]
    fn wakes_up_for_a_new_reminder() {
        let s = std::sync::Arc::new(Reminders { since: 100, ..Default::default() });
        let waiting = std::thread::spawn({ let s = s.clone(); move || s.wait() });
        std::thread::sleep(Duration::from_millis(50));
        assert!(!waiting.is_finished());
        s.inner.lock().unwrap().list = vec![Reminder { id: "a".into(), title: String::new(), at: now_ms() + 100 }];
        s.changed.notify_all();
        waiting.join().unwrap();
        assert_eq!(s.take_due(now_ms()).len(), 1);
    }
}
