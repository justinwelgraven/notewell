# Build the iPhone app on your own MacBook

GitHub often has no Xcode 27 Mac free, so the iPhone build waits (and gets cancelled after 15 minutes).
These steps make your MacBook the build machine: the iPhone app and the Mac app are then built on your Mac,
and the Mac puts the iPhone app on your iPhone. Do this once.

## 1. Tools (about 30 minutes, mostly downloading)

1. **Xcode 27** — Mac App Store → search "Xcode" → Get. Open it once, accept the licence, and when it asks which
   platforms to add, tick **iOS**. (Already have it? Check Xcode → About Xcode says 27.)
2. **Homebrew** — open Terminal and paste the install line from https://brew.sh. At the end it prints two
   "Next steps" lines (`echo … >> ~/.zprofile` and `eval …`): run them too.
3. In Terminal:
   ```
   brew install xcodegen gh
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
   ```
   Close Terminal and open it again afterwards.

## 2. Register the Mac with GitHub (5 minutes)

1. On github.com open the **notewell** repository → **Settings** → **Actions** → **Runners** →
   **New self-hosted runner** → choose **macOS** and **ARM64**.
2. GitHub shows a few blocks of commands. In Terminal run the **Download** block as shown.
3. Run the **Configure** line (`./config.sh --url … --token …`) but add ` --labels xcode-27` at the end.
   Press Enter at every question (default name, default work folder).
4. Make it start by itself whenever you're logged in, instead of `./run.sh`:
   ```
   ./svc.sh install
   ./svc.sh start
   ```
5. Back on the Runners page the Mac should now show as **Idle** (green).

## 3. Install on the iPhone (once, 10 minutes)

The MacBook puts Notewell on the iPhone itself, with your free Apple ID, and renew it before the 7 days are up.

1. **Xcode → Settings → Accounts → + → Apple Account**: sign in with your Apple ID (always the same one).
2. Don't run AltServer or Sideloadly with that Apple ID: they and Xcode can switch off each other's signing key.
3. Connect the iPhone with a cable, unlock it and tap **Trust** if it asks. In Xcode → **Open Developer Tool → Device Hub** wait
   until the iPhone is ready. From then on Wi-Fi is enough.
4. Let the runner use your keychain. As a service it runs in a session of its own, where signing fails with "User interaction is not
   allowed". In Terminal (once; again if you ever reinstall the runner service):

   ```
   cd ~/actions-runner
   plutil -replace SessionCreate -bool false ~/Library/LaunchAgents/actions.runner.*.plist
   ./svc.sh stop; ./svc.sh start
   ```
5. GitHub → Actions → **iPhone install (MacBook)** → **Run workflow**. Stay at the Mac: when macOS asks if *codesign* may use a
   key, type your Mac password and choose **Always Allow**.
6. If the app doesn't open on the iPhone: Settings → General → VPN & Device Management → your Apple ID → **Trust**.

A new version goes to the iPhone only when you start this workflow. The renewal runs by itself: twice a day a check that renews
the version on the iPhone every 3 days. The Mac has to be awake,
and the iPhone on the same Wi-Fi (or on a cable). The full build log is on the Mac:
`~/Library/Application Support/notewell-ios/build.log`.

## 4. Good to know

- Builds only run while the Mac is **on and awake** (lid closed on power is fine with an external screen;
  otherwise it sleeps). A push made while it sleeps waits and builds when it wakes.
- An iPhone install takes about 2 minutes. You can watch it on GitHub → Actions → "iPhone install (MacBook)".
- Builds only run for `main` of this repository (never for pull requests from others), so
  nobody else's code runs on your Mac.
- To stop using the Mac: in the runner folder run `./svc.sh stop` and `./svc.sh uninstall`, then remove
  it on the Runners page.
