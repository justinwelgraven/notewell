# Notewell

A simple note-taking app with an Evernote-style three-pane layout.
Built with [Tauri 2](https://tauri.app) (native shell) + React + [TipTap](https://tiptap.dev) (editor).

## Features
- Sidebar with Shortcuts, Notes, Notebooks, Tags and Trash; search across titles, text, tags and the text inside attached PDFs.
  Search filters: `tag:work`, `notebook:recipes`, `is:starred` / `is:pinned` / `is:reminder`, "exact words"; in the open
  note "n of m" with ↑/↓ (F3 / Shift+F3) jumps between matches
- Formatting: headers, fonts, sizes, colours, bold/italic/underline/strike, highlight, lists, checklists, links, alignment, quotes, code, dividers
- Spell check in English and Dutch together (right-click a misspelled word for suggestions, Add to dictionary or Ignore).
  Windows uses its own spell checker (install "Basic typing" for Dutch in Windows language settings); Mac and iPhone detect the language automatically
- Ctrl+A / ⌘A selects the whole note including the title; copying it puts the title in bold
- Pictures: paste a screenshot/photo, drag one in, or Insert → Picture (iPhone: the picture button above the keyboard). Large photos are shrunk; pictures sync through Dropbox (`/images/`)
- Pin notes to the top of the list (right-click / long-press a note, or the note's ⋯ menu)
- Search words are highlighted in the note list and in the open note
- Templates: ⋯ → Save as template puts a copy in the "Templates" notebook; New ▾ → From template makes a note from it
  (`{{date}}`, `{{time}}`, `{{weekday}}` are filled in)
- Outline (button in the note’s top bar, Ctrl+Shift+U): the note's headings on the right; click one to jump there
- Word count at the bottom of the note (selected words / all words; hover for characters)
- Focus mode (F11) also dims every paragraph except the one you're typing in
- Toggle blocks: "/" → Toggle block — a line with ▸ that shows/hides what's under it
- Dates: type `@` → today, tomorrow, a weekday, `@24 dec`, `@in 3 days`, `@2027-01-15` → a date chip; click it to change the
  date or set the note's reminder for that day
- Files and PDFs: Insert → File or PDF, or drag / paste any file into a note (up to 25 MB, synced like pictures). PDFs can
  be previewed in the note and their text is searchable; Open uses the computer's default app
- Side by side (desktop, wide window): right-click a note → Open side by side, or Shift+click a note link
- Share a note (⋯ → Share): share sheet (iPhone/Mac), copy as text, email, or save as a web page (.html with its pictures)
- Version history (note's ⋯ menu, with Dropbox): see and restore earlier versions of a note
- Backup & export (Settings): one backup file with every note and picture, a readable Markdown export, and "Restore from backup" (adds missing notes, never deletes)
- Trash empties itself after 30 days
- Links between notes: type `[[` and pick a note; the note you link to shows "Linked from" at the bottom
- Tags: rename or delete a tag everywhere (⋯ next to the tag in the sidebar, or double-click it)
- Review links (with Raindrop.io connected): go through saved links without a genre one at a time — watch, click genre / mood /
  energy, Save & next (keys: Enter save · S skip · X not for review · ← back · 1–5 stars · L/M/H energy). Each reviewed link
  becomes a note in the "Reviewed" notebook (card + description + tags; 5 stars = starred) and moves to the "Reviewed"
  collection in Raindrop, so Raindrop stays a plain bookmark saver.
  Rows (A–Z): Genre, Mood, Format (commercial, trailer, …), Subject (automotive, travel, …) — "+" adds your own option (it becomes a Raindrop tag, so it shows on
  every device). The note field spell-checks English + Dutch; Shift+Enter starts a new line.
- Saved links you link into a note get the tag `in-notewell` in Raindrop (old "Notewell: …" note lines are tidied away)
  Then in Raindrop a brief is one search, e.g. `#g/hiphop #m/upbeat #e/high`
- Find references: pick genre / mood / format / subject / energy / rating → matching reviewed links (searched in the
  Reviewed notes, so it works offline and on the phone), best rated first, playable in place; tick the ones that fit and
  "Create note" makes a note with them as cards
- Review links extras: show new, already tagged (re-review) or all links, per collection or a Raindrop search; progress
  ("… without genre · … this week"); Duplicates (same video saved twice → keep one, tags and notes merged); Mark moment (T)
  writes the video's current time into the note, and times in a note are clickable to jump there
- Note filters: the filter button above the note list narrows by notebook, tag and when it was edited
- Reminders: ⋯ → Set reminder… (later today, tomorrow, next Monday, a week, or any date); Reminders in the sidebar shows them,
  with a red count when due, and a notice pops up when one comes due
  When one is due you get a system notification, also while Notewell is hidden in the tray / menu bar (it must be running)
  and on the iPhone also when it's closed. The iPhone asks for permission the first time.
- Audio clips: Insert → Audio file, or paste / drag an MP3, WAV, M4A … into a note (up to 25 MB each); synced like pictures
- Notebook stacks: ⋯ next to a notebook → Add to stack… groups notebooks, Evernote-style
- Paste a website link → preview card (title, description, image). On the web/iPhone version the preview comes from Microlink (a public link-preview service, which sees the pasted link)
- Paste a YouTube or Spotify link → embedded player
- Ctrl+Shift+V pastes a link as plain text instead
- Light, dark or system theme (click "Notewell" at the top of the sidebar)
- Copying keeps lists, checklists and (optionally) WhatsApp-style *bold* / _italic_ in the plain text, so pasting into chat apps works
- Drag the column borders to resize; double-click a border to reset
- Ctrl+Alt+N anywhere in Windows opens a small always-on-top quick note window (while Notewell is running)
- Only one copy of the app runs at a time
- Notes saved locally, with automatic save and a backup copy

## Dropbox sync — one-time setup (about 2 minutes)
Notewell syncs through **your own** Dropbox, into the folder `Dropbox/Apps/<your app name>/`.
Each note is one small file, so edits on different devices don't clash.

1. Go to <https://www.dropbox.com/developers/apps> and click **Create app**.
2. Choose **Scoped access** → **App folder**, and give it a unique name (e.g. `Notewell-YourName`). Click **Create app**.
3. Open the **Permissions** tab, tick **files.metadata.read**, **files.content.read** and **files.content.write**, then click **Submit** at the bottom.
   (Do this *before* connecting — changed permissions only apply after reconnecting.)
4. Open the **Settings** tab:
   - under **OAuth 2 → Redirect URIs**, add `http://localhost:53682/callback` and click **Add**
   - check **Allow public clients (Implicit Grant & PKCE)** is set to **Allow**
   - copy the **App key** (the App secret is not needed)
5. In Notewell, click **Notewell** at the top of the sidebar → paste the App key → **Connect Dropbox** → approve in the browser.

Do the same last step on every device, with the same App key.

**How fast?** Changes are uploaded ~1.5 s after you stop typing, and other devices are told about
changes by Dropbox right away, so they usually appear within 2–5 seconds.
If the same note was changed on two devices before syncing, the newer version is kept and the other
is saved as "… (conflicted copy)" — nothing is lost.

## Emoji (desktop)

Type `:` and a word in a note (`:thu` → 👍, `:party` → 🥳) and pick with ↑/↓ + Enter, or click the smiley in the
toolbar for the full picker with search and your recently used emoji. Smileys followed by a space turn into emoji:
`:)` 🙂 `:D` 😀 `;)` 😉 `:(` 🙁 `:P` 😛 `<3` ❤️ `(Y)` 👍 `(N)` 👎 … (Backspace right after keeps the smiley as typed).

## Text in pictures, scans and recordings

- **Pictures:** the desktop apps and the iPhone app read the text in every picture in a note (Apple's text
  recognition on Mac / iPhone, Windows' own OCR on Windows — on the device, nothing is sent anywhere). The text is kept
  with the note, so search finds it on every device, also the web app. Hover a picture → copy button = copy its text.
  Older pictures are read the first time their note is opened on a computer or the iPhone.
- **Scanned PDFs:** PDFs without text get their first 20 pages read the same way when added.
- **Scan Document (iPhone):** attach → Scan Document: the document camera finds the page edges; each page becomes a
  picture with its text already read.
- **Audio clips (iPhone):** tap **Transcribe** under a clip (English or Nederlands). The transcript is shown under the
  player on every device, is searchable and can be copied.
- **Search** shows where a word was found when it's only in a picture, PDF or recording ("In a picture: …").

## Save web pages to "Unread"

Any page becomes a note in the notebook **Unread** (made the first time): the page's title and a link card.
Saving a page you saved before opens that note instead. In the desktop and iPhone apps the note also gets a
**Readable copy** of the article (a closed toggle under the card: text, headings and links, no menus or ads), so it's
searchable and stays readable if the page goes away.

- **iPhone (Notewell app):** tap Share in Safari, Edge or any app → **Notewell**. (First time: scroll the app row to
  the end → More → turn on Notewell.)
- **Computer (Safari, Edge, Chrome…):** make a bookmark on the bookmarks bar named *Save to Notewell* with this as its
  address, then click it on any page. The browser asks once whether it may open Notewell.

```
javascript:location.href='notewell://save?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)
```

## Shortcuts
Press **Ctrl+/** (⌘/ on Mac) in the app for the full list. Highlights:

| Windows | Mac | Action |
|---|---|---|
| Ctrl+N | ⌘N | New note |
| Ctrl+Alt+N | ⌥⌘N | Quick note window (works from any app) |
| Ctrl+Shift+N | ⇧⌘N | New notebook |
| Ctrl+F | ⌘F | Search notes |
| Ctrl+Shift+T | ⇧⌘T | Add a tag |
| `#word` | `#word` | Adds the tag "word" (Ctrl/⌘+click the hashtag to see all notes with it) |
| ↑ / ↓ in note list | ↑ / ↓ | Previous / next note |
| Delete / Backspace in note list | ⌫ | Move note to Trash (with Undo) |
| Esc in editor | Esc | Back to the note list |
| Ctrl+Shift+B / O / C | ⇧⌘B / O / C | Bulleted / numbered list / checklist |
| Ctrl+Enter | ⌘↩ | Tick checklist item |
| Ctrl+S / Esc | ⌘S / Esc | Quick note: save and close |
| Ctrl+T | ⌘T | New tab |
| Ctrl+Shift+S | ⇧⌘S | Strikethrough |
| Ctrl+Shift+H | ⇧⌘H | Highlight |
| Ctrl+K | ⌘K | Add / edit link |
| Ctrl+O | ⌘O | Quick switcher (jump to a note by title) |
| Ctrl+Shift+U | ⇧⌘U | Show / hide the outline |
| F3 / Shift+F3 | ⌘G / ⇧⌘G | Next / previous search match in the note |
| `/` | `/` | Insert menu (headers, lists, table, toggle, date, picture, file, …) |
| `@` | `@` | Date chip |
| Ctrl+click | ⌘-click | Open a link |
| F11 | F11 | Focus mode |

## Where notes are stored
- Windows: `%APPDATA%\com.notewell.desktop\notewell-data.json`
- Mac: `~/Library/Application Support/com.notewell.desktop/notewell-data.json`

(plus a `.bak` backup of the previous save). Pictures are kept in the app's browser storage (IndexedDB) and in Dropbox.
Web/iPhone: everything in the browser's IndexedDB (one entry per note). The Dropbox sign-in is kept in Windows Credential Manager / the macOS Keychain.

## This project folder lives in Dropbox
`node_modules` and `dist` are marked as **ignored by Dropbox** (done automatically by `npm install`),
because each computer needs its own copy. Rust's build output is kept outside the project
(`%LOCALAPPDATA%\notewell-build` on Windows, `~/Library/Caches/notewell-build` on Mac).
Always run `npm install` once on a computer before building there.

## Build on Windows
Needs Node.js LTS, Rust (rustup) and Visual Studio Build Tools (C++).
```powershell
npm install
npm run tauri dev      # run the app with live reload
npm run tauri build    # installer → %LOCALAPPDATA%\notewell-build\release\bundle\nsis\
```

## Build on Mac
One-time setup in Terminal:
```bash
xcode-select --install                                           # Apple's command line tools
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh   # Rust
brew install node                                                # Node.js (or the installer from nodejs.org)
```
Then, in the project folder (in Dropbox):
```bash
npm install
npm run tauri build    # → ~/Library/Caches/notewell-build/release/bundle/dmg/Notewell_0.1.0_*.dmg
```
Open the `.dmg` and drag Notewell to Applications. Because the app isn't signed with an Apple Developer ID,
macOS blocks it the first time: **right-click Notewell → Open → Open** (only needed once).

On Mac, Notewell lives in the **menu bar** (top-right) when its window is closed; ⌥⌘N works from anywhere.

### Or let GitHub build it
`.github/workflows/build.yml` builds the Mac (Apple Silicon + Intel) and Windows versions on GitHub.
Push the project to a GitHub repository, open **Actions → Build Notewell → Run workflow**,
and download the results under **Artifacts**.

## Web version (iPhone)
The same app runs in Safari and can be added to the iPhone home screen. It syncs through the same Dropbox.

**Build it:** `npm run build:web` → the `web` folder (a handful of static files).

**Online at:** <https://justinwelgraven.github.io/notewell/> — published automatically by GitHub Pages
(`.github/workflows/web.yml`) on every push. Free, no ads or badges.

**Let Dropbox accept sign-ins from the web version:** in your Dropbox app (<https://www.dropbox.com/developers/apps>) → **Settings → Redirect URIs**,
add `https://justinwelgraven.github.io/notewell/` (with the trailing slash).
**On the iPhone:**
1. Open the address in **Safari**.
2. Tap **Share → Add to Home Screen**. Open Notewell from the home screen icon from now on (it then runs full-screen, and iOS keeps its data safe).
3. Tap ☰ → **Notewell** → paste the App key → **Connect Dropbox**.

Notes on the web version:
- The site itself contains no notes — they're only in your browser and your Dropbox, after you sign in.
- Link *preview cards* can't be fetched by a web page (browsers block reading other sites), so on the web a pasted link shows as a simple card with the site name; previews made on the desktop sync over fine. YouTube/Spotify players work.
- No quick-note shortcut or tray on the web, of course.

## Automatic updates
Every push to GitHub (`main`):
- **GitHub Actions** (`.github/workflows/build.yml`) builds Mac + Windows, numbers it `0.1.<build>` and publishes a release.
  Installed desktop apps check at startup and every 6 hours and show **"Restart to update"**.
- **GitHub Pages** rebuilds and publishes the web version (`.github/workflows/web.yml`).
  Put **[web only]** in a commit message to update just the web version without a new desktop release.

Updates are signed with the private key `notewell.key`, kept in this project folder in Dropbox (and in `%USERPROFILE%\.tauri\` on the PC). It is never committed to Git (`*.key` is ignored) —
**keep a backup of it** (e.g. in a password manager). Without it, installed apps can't be updated anymore and would need a reinstall.
The same key is stored as the GitHub secret `TAURI_SIGNING_PRIVATE_KEY`.

The Git repository lives on the Windows PC (`.git` is excluded from Dropbox to avoid corruption); GitHub is the shared copy.

## Roadmap
- Native iOS app (needs a Mac with Xcode and an Apple Developer account) — the web version covers the iPhone for now
