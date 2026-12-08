// The Swift side (ios/) is built by tauri-plugin; the commands below can be called from the page as
// invoke("plugin:notewell-native|<name>") and are answered by NotewellNativePlugin.swift.
const COMMANDS: &[&str] = &["start", "update", "share"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
