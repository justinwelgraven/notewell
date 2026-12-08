#!/bin/bash
# Sets up this Mac as the self-hosted GitHub runner for Notewell's iPhone build.
# Run in Terminal:  bash <(curl -fsSL https://raw.githubusercontent.com/justinwelgraven/notewell/ios-app/scripts/mac-runner-setup.sh)
set -euo pipefail
REPO="justinwelgraven/notewell"
DIR="$HOME/actions-runner"
say() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }

say "Checking for Xcode 27"
XCODE=""
for app in /Applications/Xcode*.app; do
  [ -d "$app" ] || continue
  v=$(defaults read "$app/Contents/Info" CFBundleShortVersionString 2>/dev/null || true)
  echo "  $app  →  $v"
  case "$v" in 27*) XCODE="$app";; esac
done
if [ -z "$XCODE" ]; then
  echo "No Xcode 27 found. Install Xcode 27 (App Store or developer.apple.com/download), open it once, then run this again."
  exit 1
fi
export DEVELOPER_DIR="$XCODE/Contents/Developer"
xcodebuild -runFirstLaunch >/dev/null 2>&1 || true
# Tauri needs the iOS (simulator) runtime too, not only the SDK that ships inside Xcode.
if ! xcrun simctl list runtimes 2>/dev/null | grep -q '^iOS 27'; then
  say "Downloading the iOS 27 platform (a few GB, takes a while)"
  xcodebuild -downloadPlatform iOS
fi
xcrun simctl list runtimes | grep '^iOS' || { echo "iOS platform still missing"; exit 1; }

say "Homebrew"
if ! command -v brew >/dev/null; then
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi
eval "$(/opt/homebrew/bin/brew shellenv 2>/dev/null || /usr/local/bin/brew shellenv)"
brew install xcodegen gh node cocoapods >/dev/null || brew install xcodegen gh node cocoapods

say "Rust"
if ! command -v rustup >/dev/null && [ ! -x "$HOME/.cargo/bin/rustup" ]; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
fi
source "$HOME/.cargo/env"
rustup target add aarch64-apple-ios

say "GitHub sign-in (needed once to register the runner)"
gh auth status >/dev/null 2>&1 || gh auth login --web --git-protocol https

if [ -f "$DIR/.runner" ]; then
  say "Runner already registered — making sure it is running"
  cd "$DIR"; ./svc.sh start || true
  exit 0
fi

say "Downloading the GitHub runner"
mkdir -p "$DIR"; cd "$DIR"
TAG=$(gh api repos/actions/runner/releases/latest --jq .tag_name)
VER=${TAG#v}
curl -fsSL -o runner.tgz "https://github.com/actions/runner/releases/download/$TAG/actions-runner-osx-arm64-$VER.tar.gz"
tar xzf runner.tgz && rm runner.tgz

say "Registering it with $REPO"
TOKEN=$(gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token)
./config.sh --unattended --url "https://github.com/$REPO" --token "$TOKEN" \
  --name "$(scutil --get LocalHostName)" --labels xcode-27 --replace

say "Starting it as a background service (starts with the Mac)"
./svc.sh install
./svc.sh start

say "Done. The waiting iPhone build will start on this Mac within a minute."
echo "Keep the Mac awake and plugged in while it builds (System Settings → Battery → Options → prevent sleep on power adapter)."
