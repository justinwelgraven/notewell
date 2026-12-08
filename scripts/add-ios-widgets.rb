# Adds Notewell's widget extension (src-tauri/native-ios/widgets) to the Xcode project that `tauri ios init`
# generates in CI (src-tauri/gen/apple/project.yml, an XcodeGen spec), then the workflow regenerates the project.
# Ruby because macOS always has it, with YAML built in.
#
#   ruby scripts/add-ios-widgets.rb [path/to/project.yml]
require "yaml"
require "json"

spec = ARGV[0] || "src-tauri/gen/apple/project.yml"
yaml =
  begin
    YAML.load_file(spec, aliases: true)
  rescue ArgumentError
    YAML.load_file(spec)
  end

conf = JSON.parse(File.read("src-tauri/tauri.conf.json"))
version = conf["version"]
app_id = conf["identifier"]

targets = yaml.fetch("targets")
app_name, app = targets.find { |_, t| t["type"] == "application" }
abort "no application target in #{spec}" unless app

targets["NotewellWidgets"] = {
  "type" => "app-extension",
  "platform" => "iOS",
  "deploymentTarget" => "17.0",
  "sources" => [{ "path" => "../../native-ios/widgets" }],
  "info" => {
    "path" => "NotewellWidgets/Info.plist",
    "properties" => {
      "CFBundleDisplayName" => "Notewell",
      "CFBundleShortVersionString" => version,
      "CFBundleVersion" => version,
      "NSExtension" => { "NSExtensionPointIdentifier" => "com.apple.widgetkit-extension" },
    },
  },
  "settings" => {
    "base" => {
      "PRODUCT_BUNDLE_IDENTIFIER" => "#{app_id}.widgets",
      "SWIFT_VERSION" => "5.0",
      "TARGETED_DEVICE_FAMILY" => "1,2",
      "SKIP_INSTALL" => "YES",
      "LD_RUNPATH_SEARCH_PATHS" => "$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks",
    },
  },
}

deps = (app["dependencies"] ||= [])
deps << { "target" => "NotewellWidgets", "embed" => true } unless deps.any? { |d| d["target"] == "NotewellWidgets" }

File.write(spec, yaml.to_yaml)
puts "Added NotewellWidgets (#{app_id}.widgets, #{version}) to #{app_name} in #{spec}"
