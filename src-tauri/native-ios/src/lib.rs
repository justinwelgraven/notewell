//! Notewell's native iPhone frame: on iOS the page (the note editor) is hosted inside a SwiftUI
//! NavigationSplitView with a native sidebar, note list, search and toolbars (ios/Sources).
//! Everywhere else this plugin does nothing.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_notewell_native);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("notewell-native")
        .setup(|_app, _api| {
            #[cfg(target_os = "ios")]
            _api.register_ios_plugin(init_plugin_notewell_native)?;
            Ok(())
        })
        .build()
}
