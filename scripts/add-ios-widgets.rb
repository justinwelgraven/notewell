# Adds Notewell's widget and share extensions (src-tauri/native-ios/widgets, share) to the Xcode project that `tauri ios init`
# generates in CI (src-tauri/gen/apple/project.yml, an XcodeGen spec), then the workflow regenerates the project.
# Ruby because macOS always has it, with YAML built in.
#
#   ruby scripts/add-ios-widgets.rb [path/to/project.yml] [all|widgets]   (widgets = without the share extension)
require "yaml"
require "json"

spec = ARGV[0] || "src-tauri/gen/apple/project.yml"
only_widgets = ARGV[1] == "widgets"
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

# Shared by both extensions: same version as the app, its bundle id + a suffix.
def extension_target(source, suffix, version, app_id, ns_extension, extra_settings = {})
  {
    "type" => "app-extension",
    "platform" => "iOS",
    "deploymentTarget" => "17.0",
    "sources" => [{ "path" => "../../native-ios/#{source}" }],
    "info" => {
      "path" => "#{source}/Info.plist",
      "properties" => {
        "CFBundleDisplayName" => "Notewell",
        "CFBundleShortVersionString" => version,
        "CFBundleVersion" => version,
        "NSExtension" => ns_extension,
      },
    },
    "settings" => {
      "base" => {
        "PRODUCT_BUNDLE_IDENTIFIER" => "#{app_id}.#{suffix}",
        "SWIFT_VERSION" => "5.0",
        "TARGETED_DEVICE_FAMILY" => "1,2",
        "SKIP_INSTALL" => "YES",
        "LD_RUNPATH_SEARCH_PATHS" => "$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks",
      }.merge(extra_settings),
    },
  }
end

# Widgets (src-tauri/native-ios/widgets).
targets["NotewellWidgets"] = extension_target(
  "widgets", "widgets", version, app_id,
  { "NSExtensionPointIdentifier" => "com.apple.widgetkit-extension" },
)

# "Notewell" in the share sheet (src-tauri/native-ios/share): pages → notewell://save → a note in "Unread".
# (Xcode 27 requires APPLICATION_EXTENSION_API_ONLY = YES on extensions: the share extension opens Notewell through
# the Objective-C runtime instead of UIApplication.open.)
targets["NotewellShare"] = extension_target(
  "share", "share", version, app_id,
  {
    "NSExtensionPointIdentifier" => "com.apple.share-services",
    "NSExtensionPrincipalClass" => "ShareViewController",
    "NSExtensionAttributes" => {
      "NSExtensionActivationRule" => {
        "NSExtensionActivationSupportsWebURLWithMaxCount" => 1,
        "NSExtensionActivationSupportsText" => true,
      },
    },
  },
)

targets.delete("NotewellShare") if only_widgets

deps = (app["dependencies"] ||= [])
(only_widgets ? %w[NotewellWidgets] : %w[NotewellWidgets NotewellShare]).each do |name|
  deps << { "target" => name, "embed" => true } unless deps.any? { |d| d["target"] == name }
end

File.write(spec, yaml.to_yaml)
puts "Added #{only_widgets ? "NotewellWidgets" : "NotewellWidgets + NotewellShare"} (#{version}) to #{app_name} in #{spec}"
