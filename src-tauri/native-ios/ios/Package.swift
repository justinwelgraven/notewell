// swift-tools-version:5.9

import PackageDescription

let package = Package(
  name: "tauri-plugin-notewell-native",
  platforms: [
    .macOS(.v13),
    .iOS(.v16),
  ],
  products: [
    .library(
      name: "tauri-plugin-notewell-native",
      type: .static,
      targets: ["tauri-plugin-notewell-native"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-notewell-native",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)
