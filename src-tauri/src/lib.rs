mod dropbox;
mod files;
mod links;
#[cfg(desktop)]
mod ocr;
#[cfg(target_os = "ios")]
mod ios;
mod raindrop;
#[cfg(desktop)]
mod reminders;
mod spell;

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::{fs, path::PathBuf, time::Duration};
#[cfg(desktop)]
use tauri::{Emitter, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri::{AppHandle, Manager};

const DATA_FILE: &str = "notewell-data.json";
const MAX_HTML_BYTES: usize = 3 * 1024 * 1024;

#[cfg(windows)]
#[tauri::command]
fn set_caption_colors(window: tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    // Match the editor's --bg and --text. Neutral grays have identical RGB and COLORREF values.
    let colors: [(_, u32); 2] = [
        (DWMWA_CAPTION_COLOR, if dark { 0x212121 } else { 0xffffff }),
        (DWMWA_TEXT_COLOR, if dark { 0xe2e2e2 } else { 0x333333 }),
    ];
    for (attribute, color) in colors {
        // DWM reads a single COLORREF synchronously from this local value.
        unsafe { DwmSetWindowAttribute(hwnd, attribute, (&color as *const u32).cast(), 4) }
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn data_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(DATA_FILE))
}

/// The saved notes (None on first launch). A damaged file is set aside and the newest readable backup used instead.
#[tauri::command]
fn load_data(app: AppHandle) -> Result<files::Loaded, String> {
    files::load_notes(&data_path(&app)?, &files::backups_dir(&app)?)
}

/// Writes the notes JSON atomically (temp file + rename), keeps the previous version (.bak) and a
/// daily backup of the last 14 days (files.rs).
#[tauri::command]
fn save_data(app: AppHandle, data: String) -> Result<(), String> {
    let path = data_path(&app)?;
    let tmp = path.with_extension("json.tmp");
    files::write_synced(&tmp, &data)?;
    if path.exists() {
        let _ = fs::copy(&path, path.with_extension("json.bak"));
    }
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    files::daily_backup(&app, &data);
    Ok(())
}

/// Spell check in English and Dutch (Windows). WebView2 checks spelling with Windows' own spell
/// checker, but only for the languages in its "spellcheck.dictionaries" setting, which starts out as
/// just the Windows display language. Add both to its settings file before any window opens.
/// (Mac and iPhone use the system spell checker, which detects the language by itself.)
#[cfg(windows)]
fn enable_spellcheck_languages(identifier: &str) {
    const WANTED: [&str; 2] = ["en-US", "nl-NL"];
    let Ok(local) = std::env::var("LOCALAPPDATA") else { return };
    let path = PathBuf::from(local).join(identifier).join("EBWebView").join("Default").join("Preferences");
    let mut prefs: serde_json::Value = match fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| serde_json::json!({})),
        Err(_) => serde_json::json!({}),
    };
    if !prefs.is_object() {
        return;
    }
    let current: Vec<String> = prefs
        .pointer("/spellcheck/dictionaries")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default();
    if WANTED.iter().all(|w| current.iter().any(|c| c == w)) {
        return; // already set
    }
    let mut dictionaries = current;
    for w in WANTED {
        if !dictionaries.iter().any(|c| c == w) {
            dictionaries.push(w.to_string());
        }
    }
    prefs["spellcheck"]["dictionaries"] = serde_json::json!(dictionaries);
    prefs["spellcheck"]["use_spelling_service"] = serde_json::json!(false); // never send text online
    prefs["intl"]["accept_languages"] = serde_json::json!(dictionaries.join(","));
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(&path, prefs.to_string());
}

/// Mac: WKWebView only underlines misspellings when the app's "Check Spelling While Typing" setting is
/// on. Apps normally switch it on via Edit → Spelling and Grammar; Notewell has no such menu item, so it
/// stayed off. Turn it on (the macOS spell checker then detects English / Dutch by itself).
#[cfg(target_os = "macos")]
fn enable_mac_spellcheck() {
    use objc2_foundation::{NSString, NSUserDefaults};
    let defaults = NSUserDefaults::standardUserDefaults();
    defaults.setBool_forKey(true, &NSString::from_str("WebContinuousSpellCheckingEnabled"));
    // Check each piece of text in the language it's written in (English, Dutch, …) instead of one
    // fixed language — the same as "Automatic by Language" in System Settings.
    objc2_app_kit::NSSpellChecker::sharedSpellChecker().setAutomaticallyIdentifiesLanguages(true);
}

#[cfg(all(test, windows))]
mod spellcheck_tests {
    use super::*;

    #[test]
    fn adds_dutch_and_keeps_other_settings() {
        let tmp = std::env::temp_dir().join(format!("nw-spell-{}", std::process::id()));
        let prefs = tmp.join("test.id").join("EBWebView").join("Default").join("Preferences");
        fs::create_dir_all(prefs.parent().unwrap()).unwrap();
        fs::write(&prefs, r#"{"spellcheck":{"dictionaries":["en-US"]},"other":{"keep":1}}"#).unwrap();
        std::env::set_var("LOCALAPPDATA", &tmp);
        enable_spellcheck_languages("test.id");
        let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(&prefs).unwrap()).unwrap();
        assert_eq!(v["spellcheck"]["dictionaries"], serde_json::json!(["en-US", "nl-NL"]));
        assert_eq!(v["other"]["keep"], 1);
        // Second run: nothing to change.
        let before = fs::read_to_string(&prefs).unwrap();
        enable_spellcheck_languages("test.id");
        assert_eq!(before, fs::read_to_string(&prefs).unwrap());
        let _ = fs::remove_dir_all(&tmp);
    }
}

/// A free path for `name` in `dir` ("name (2).ext" when taken), with unsafe characters replaced.
fn unique_path(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let safe: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || " ._-()".contains(c) { c } else { '_' })
        .collect();
    let safe = if safe.trim_start_matches('.').is_empty() { "file".to_string() } else { safe };
    let (stem, ext) = match safe.rfind('.') {
        Some(i) if i > 0 => (safe[..i].to_string(), safe[i..].to_string()),
        _ => (safe.clone(), String::new()),
    };
    let mut path = dir.join(&safe);
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    path
}

/// Writes an export/backup file to the Downloads folder (never overwriting) and returns its path.
#[tauri::command]
fn save_export(app: AppHandle, name: String, contents: String) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = unique_path(&dir, &name);
    fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Decodes the base64 part of a data URL ("data:<type>;base64,<data>").
fn data_url_bytes(data_url: &str) -> Result<Vec<u8>, String> {
    let b64 = data_url.split_once(";base64,").map(|(_, d)| d).ok_or("not a data URL")?;
    let mut out = Vec::with_capacity(b64.len() * 3 / 4);
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in b64.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\n' | b'\r' | b' ' => continue,
            _ => return Err("bad base64".into()),
        } as u32;
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Ok(out)
}

/// A file attached to a note (PDF, document, …): `open` writes a copy to Notewell's cache folder and opens
/// it with the system's default app; otherwise it's saved to Downloads. Returns the file's path.
#[tauri::command]
fn attachment_file(app: AppHandle, name: String, data_url: String, open: bool) -> Result<String, String> {
    let bytes = data_url_bytes(&data_url)?;
    let dir = if open {
        let d = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("attachments");
        // Old copies are only for viewing; start clean so the folder doesn't grow.
        let _ = fs::remove_dir_all(&d);
        d
    } else {
        app.path().download_dir().map_err(|e| e.to_string())?
    };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = unique_path(&dir, &name);
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    if open {
        use tauri_plugin_opener::OpenerExt;
        app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod attachment_tests {
    #[test]
    fn decodes_data_urls() {
        assert_eq!(super::data_url_bytes("data:text/plain;base64,aGVsbG8gd29ybGQ=").unwrap(), b"hello world");
        assert_eq!(super::data_url_bytes("data:x;base64,AAE=").unwrap(), vec![0u8, 1]);
        assert!(super::data_url_bytes("hello").is_err());
    }
}

#[derive(serde::Serialize)]
struct FetchedPage {
    final_url: String,
    html: String,
}

/// Fetches a web page's HTML so the UI can read its Open Graph tags for link previews.
/// Done natively because the web view itself is blocked by CORS.
#[tauri::command]
async fn fetch_page(url: String) -> Result<FetchedPage, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Only http(s) URLs are supported".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36 Notewell/0.1")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&url)
        .header("Accept", "text/html,application/xhtml+xml")
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let final_url = resp.url().to_string();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let slice = &bytes[..bytes.len().min(MAX_HTML_BYTES)];
    Ok(FetchedPage {
        final_url,
        html: String::from_utf8_lossy(slice).into_owned(),
    })
}

#[cfg(desktop)]
const QUICK_W: f64 = 460.0;
#[cfg(desktop)]
const QUICK_H: f64 = 540.0;

/// Opens the small always-on-top quick note window, or brings it forward if already open.
/// Must be `async`: on Windows, creating a window from a synchronous command deadlocks the app
/// (the menu button hung Notewell; the shortcut and tray menu don't go through a command).
#[cfg(desktop)]
#[tauri::command]
async fn open_quick_note(app: AppHandle) {
    show_quick_note(&app);
}

#[cfg(desktop)]
fn show_quick_note(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("quick") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let mut builder = WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("index.html".into()))
        .title("Quick Note")
        .inner_size(QUICK_W, QUICK_H)
        .min_inner_size(340.0, 300.0)
        .always_on_top(true)
        // Mac: the first click on the window already places the cursor (not just brings it forward).
        .accept_first_mouse(true)
        // Files dragged in reach the page (HTML drag and drop), like the main window ("dragDropEnabled": false).
        .disable_drag_drop_handler()
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .focused(true);
    // Bottom-right corner of the screen, like a sticky note.
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
        builder = builder.position(
            (size.width - QUICK_W - 28.0).max(0.0),
            (size.height - QUICK_H - 90.0).max(0.0),
        );
    }
    if let Ok(w) = builder.build() {
        let _ = w.set_focus();
    }
}

/// Opens a note in a window of its own (double-click in the note list), or brings that window forward.
/// `async` for the same reason as `open_quick_note`. The page finds its note in the window's label ("note-<id>").
#[cfg(desktop)]
#[tauri::command]
async fn open_note_window(app: AppHandle, id: String, title: String) -> Result<(), String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("bad note id".into());
    }
    let label = format!("note-{id}");
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let w = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(780.0, 820.0)
        .min_inner_size(420.0, 360.0)
        .accept_first_mouse(true)
        .disable_drag_drop_handler()
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .focused(true)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    Ok(())
}

#[cfg(desktop)]
/// Called by a window's page once it has saved, to actually close that window.
#[tauri::command]
fn finish_close(window: tauri::WebviewWindow) {
    let _ = window.destroy();
}

/// Set when the user chose Quit, so closing the main window really exits
/// instead of hiding to the tray.
#[cfg(desktop)]
struct Quitting(AtomicBool);

/// Asks a window's page to save and close itself (`finish_close`).
/// If the page doesn't answer within a few seconds (e.g. it froze), the window is closed anyway.
#[cfg(desktop)]
fn request_page_close(app: &AppHandle, label: &str) {
    let Some(window) = app.get_webview_window(label) else { return };
    if app.emit_to(label, "app-close-requested", ()).is_err() {
        let _ = window.destroy();
        return;
    }
    let app = app.clone();
    let label = label.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.destroy();
        }
    });
}

#[cfg(desktop)]
fn handle_close_request(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    api.prevent_close();
    let app = window.app_handle();
    let quitting = app.state::<Quitting>().0.load(Ordering::SeqCst);
    if window.label() == "main" && !quitting && cfg!(desktop) {
        // X button on the main window: keep running in the tray so Ctrl+Alt+N keeps working.
        // The page stays alive in the background, so its autosave still finishes.
        let _ = window.hide();
    } else {
        request_page_close(app, window.label());
    }
}

#[cfg(desktop)]
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg(desktop)]
/// Really quits: the main page saves first, then the app exits.
fn quit_app(app: &AppHandle) {
    app.state::<Quitting>().0.store(true, Ordering::SeqCst);
    // The quick note and notes in their own window first: they hand their last changes to the main window.
    let others: Vec<String> = app.webview_windows().into_keys().filter(|l| l != "main").collect();
    if !others.is_empty() {
        for label in &others {
            request_page_close(app, label);
        }
        let app = app.clone();
        std::thread::spawn(move || {
            for _ in 0..20 {
                std::thread::sleep(Duration::from_millis(100));
                if app.webview_windows().keys().all(|l| l == "main") {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(150)); // the main page takes in what they sent
            close_main(&app);
        });
        return;
    }
    close_main(app);
}

#[cfg(desktop)]
fn close_main(app: &AppHandle) {
    if app.get_webview_window("main").is_some() {
        request_page_close(app, "main");
    } else {
        app.exit(0);
    }
}

#[cfg(desktop)]
#[tauri::command]
fn quit(app: AppHandle) {
    quit_app(&app);
}

#[cfg(desktop)]
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let open = MenuItem::with_id(app, "open", "Open Notewell", true, None::<&str>)?;
    let quick = MenuItem::with_id(app, "quick", format!("New quick note\t{QUICK_LABEL}"), true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Notewell", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quick, &sep, &quit])?;

    let mut tray = TrayIconBuilder::with_id("notewell")
        .tooltip(format!("Notewell · {QUICK_LABEL} for a quick note"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "quick" => show_quick_note(app),
            "quit" => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    // macOS menu bar: a black "template" image that the system tints for light/dark menu bars.
    #[cfg(target_os = "macos")]
    {
        tray = tray
            .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))?)
            .icon_as_template(true);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// The system-wide quick note shortcut: Ctrl+Alt+N on Windows/Linux, Option+Cmd+N on Mac.
#[cfg(desktop)]
fn quick_note_modifiers() -> tauri_plugin_global_shortcut::Modifiers {
    use tauri_plugin_global_shortcut::Modifiers;
    if cfg!(target_os = "macos") {
        Modifiers::SUPER | Modifiers::ALT
    } else {
        Modifiers::CONTROL | Modifiers::ALT
    }
}

#[cfg(all(desktop, target_os = "macos"))]
const QUICK_LABEL: &str = "⌥⌘N";
#[cfg(all(desktop, not(target_os = "macos")))]
const QUICK_LABEL: &str = "Ctrl+Alt+N";

/// iPhone (sideloaded with AltStore, 2026-12-08): the native shell only hosts the web view. The page runs
/// exactly like the web app (IndexedDB storage, Dropbox / Raindrop over fetch), so no commands are needed.
#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notewell_native::init());
    #[cfg(target_os = "ios")]
    let builder = builder
        .manage(links::PendingUrls::default())
        .invoke_handler(tauri::generate_handler![ios::ios_set_theme, links::pending_urls])
        .setup(|app| {
            if let Some(w) = app.get_webview_window("main") {
                ios::calm_webview(&w);
            }
            Ok(())
        });
    let app = builder.build(tauri::generate_context!()).expect("error while building Notewell");
    app.run(|_app, _event| {
        // Opened from a widget (notewell://new …).
        #[cfg(target_os = "ios")]
        {
            if let tauri::RunEvent::Opened { urls } = _event {
                links::open_urls(_app, urls.into_iter().map(|u| u.to_string()).collect());
            }
        }
    });
}

#[cfg(desktop)]
pub fn run() {
    // Before any window (and its WebView2 browser) starts: spell check English + Dutch.
    #[cfg(windows)]
    enable_spellcheck_languages("com.notewell.desktop");
    #[cfg(target_os = "macos")]
    enable_mac_spellcheck();

    let builder = tauri::Builder::default().manage(Quitting(AtomicBool::new(false)));

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        // Starting Notewell again just brings the open window forward,
        // so two copies never overwrite each other's notes. On Windows a notewell:// link (the "Save to Notewell"
        // bookmark button) starts Notewell with the link as an argument: hand it to the running app.
        links::open_urls(app, args);
        show_main(app);
    }));
    // Registers notewell:// with Windows (Mac: in the app bundle's Info.plist, from tauri.conf.json).
    let builder = builder.plugin(tauri_plugin_deep_link::init());

    let builder = builder.plugin(tauri_plugin_opener::init());

    // Reminders as system notifications.
    let builder = builder.plugin(tauri_plugin_notification::init()).manage(reminders::Reminders::default());

    // Automatic updates: checks GitHub releases, installs signed updates, restarts the app.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    #[cfg(desktop)]
    let builder = {
        use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
        builder
            .plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(|app, shortcut, event| {
                        if event.state() == ShortcutState::Pressed && shortcut.matches(quick_note_modifiers(), Code::KeyN) {
                            show_quick_note(app);
                        }
                    })
                    .build(),
            )
            .setup(|app| {
                #[cfg(windows)]
                {
                    use tauri_plugin_deep_link::DeepLinkExt;
                    if let Err(e) = app.deep_link().register("notewell") {
                        eprintln!("Could not register notewell:// links: {e}");
                    }
                }
                // Started by a notewell:// link (Windows passes it as an argument).
                links::open_urls(app.handle(), std::env::args().collect());
                let quick = Shortcut::new(Some(quick_note_modifiers()), Code::KeyN);
                if let Err(e) = app.global_shortcut().register(quick) {
                    eprintln!("Could not register {QUICK_LABEL} (another app may be using it): {e}");
                }
                build_tray(app)?;
                reminders::watch(app.handle().clone());
                Ok(())
            })
    };

    builder
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => handle_close_request(window, api),
            // The main window owns the notes, so once it's gone (after Quit) the app exits.
            WindowEvent::Destroyed if window.label() == "main" => window.app_handle().exit(0),
            _ => {}
        })
        .manage(dropbox::DropboxState::default())
        .manage(links::PendingUrls::default())
        .invoke_handler(tauri::generate_handler![
            links::pending_urls,
            #[cfg(windows)]
            set_caption_colors,
            load_data,
            save_data,
            save_export,
            attachment_file,
            files::image_file_read,
            files::image_file_write,
            files::image_file_list,
            files::image_file_delete,
            files::backups_folder,
            spell::spell_languages,
            spell::spell_check,
            spell::spell_suggest,
            spell::spell_add,
            spell::spell_ignore,
            fetch_page,
            ocr::ocr_image,
            reminders::set_reminders,
            open_quick_note,
            open_note_window,
            finish_close,
            quit,
            raindrop::raindrop_connected,
            raindrop::raindrop_set_token,
            raindrop::raindrop_request,
            dropbox::dropbox_status,
            dropbox::dropbox_connect,
            dropbox::dropbox_disconnect,
            dropbox::dropbox_request
        ])
        .build(tauri::generate_context!())
        .expect("error while running Notewell")
        .run(|app, event| match event {
            // Cmd+Q / app-menu Quit / logout: save first, then exit.
            tauri::RunEvent::ExitRequested { api, .. } if !app.state::<Quitting>().0.load(Ordering::SeqCst) => {
                api.prevent_exit();
                quit_app(app);
            }
            // Clicking the Dock icon while the window is hidden brings it back.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => show_main(app),
            // Mac: a notewell:// link (the "Save to Notewell" bookmark button) arrives as an event.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Opened { urls } => {
                links::open_urls(app, urls.into_iter().map(|u| u.to_string()).collect());
                show_main(app);
            }
            _ => {}
        });
}
