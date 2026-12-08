//! iPhone app only (Tauri iOS shell, sideloaded with AltStore): small native touches the web version can't do.

use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{class, msg_send, sel};

/// Removes iOS's own ↑ ↓ ✓ bar above the keyboard (WebKit's "form accessory" view), so only Notewell's
/// formatting bar sits there. WKContentView's `inputAccessoryView` is made to return nil for the whole app.
pub fn hide_keyboard_accessory() {
    unsafe extern "C-unwind" fn no_accessory(_this: *mut AnyObject, _cmd: Sel) -> *mut AnyObject {
        std::ptr::null_mut()
    }
    let Some(cls) = AnyClass::get(c"WKContentView") else { return };
    let Some(method) = cls.instance_method(sel!(inputAccessoryView)) else { return };
    unsafe {
        let imp: Imp = std::mem::transmute(no_accessory as unsafe extern "C-unwind" fn(*mut AnyObject, Sel) -> *mut AnyObject);
        method.set_implementation(imp);
    }
}

/// No rubber-band bounce of the whole page (the note list and the note scroll by themselves).
pub fn calm_webview(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        let wk = webview.inner() as *mut AnyObject;
        if wk.is_null() {
            return;
        }
        let scroll: *mut AnyObject = msg_send![wk, scrollView];
        if !scroll.is_null() {
            let _: () = msg_send![scroll, setBounces: false];
        }
    });
}

/// Light / dark from the app's own theme switch, so the status bar's clock and icons stay readable.
#[tauri::command]
pub fn ios_set_theme(app: tauri::AppHandle, dark: bool, system: Option<bool>) {
    // "System": no override, so the app (and the page's prefers-color-scheme) follows iOS.
    let style: isize = if system.unwrap_or(false) { 0 } else if dark { 2 } else { 1 };
    let _ = app.run_on_main_thread(move || unsafe {
        let ui_app: *mut AnyObject = msg_send![class!(UIApplication), sharedApplication];
        if ui_app.is_null() {
            return;
        }
        let windows: *mut AnyObject = msg_send![ui_app, windows];
        if windows.is_null() {
            return;
        }
        let count: usize = msg_send![windows, count];
        for i in 0..count {
            let w: *mut AnyObject = msg_send![windows, objectAtIndex: i];
            // UIUserInterfaceStyle: 0 = follow the system, 1 = light, 2 = dark.
            let _: () = msg_send![w, setOverrideUserInterfaceStyle: style];
        }
    });
}

/// `notewell://new`, `notewell://checklist`, `notewell://search` (widgets, Home Screen quick actions) that arrived
/// before the page was ready to handle them; the page takes them once on start (`ios_pending_urls`).
#[derive(Default)]
pub struct PendingUrls(pub std::sync::Mutex<Vec<String>>);

#[tauri::command]
pub fn ios_pending_urls(state: tauri::State<'_, PendingUrls>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

/// An app link arrived: keep it for a page that isn't ready yet, and tell a running page right away.
pub fn open_urls(app: &tauri::AppHandle, urls: Vec<String>) {
    use tauri::{Emitter, Manager};
    if let Some(state) = app.try_state::<PendingUrls>() {
        state.0.lock().unwrap().extend(urls.iter().cloned());
    }
    let _ = app.emit("notewell-open-url", urls);
}
