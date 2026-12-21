// The Swift side (ios/) is built by tauri-plugin; the commands below can be called from the page as
// invoke("plugin:notewell-native|<name>") and are answered by NotewellNativePlugin.swift.
const COMMANDS: &[&str] = &["start", "update", "share", "haptic", "ocr", "transcribe", "webpage"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
    // The Swift side uses SwiftUI. Link it by name: auto-linking it from the static library makes ld pick
    // SwiftUICore, which apps may not link directly (Xcode 27: "not an allowed client").
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rustc-link-lib=framework=SwiftUI");
        println!("cargo:rustc-link-lib=framework=WidgetKit");
        // Recognition.swift: text in pictures, transcripts, document camera.
        println!("cargo:rustc-link-lib=framework=Vision");
        println!("cargo:rustc-link-lib=framework=VisionKit");
        println!("cargo:rustc-link-lib=framework=Speech");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
    }
}
