# Notewell: notes for Claude

A personal note-taking app (Evernote-style layout, UpNote-style simplicity) for Windows, macOS, iPhone (web) — built by Claude Code with Justin.
User-facing docs, setup and build steps: **README.md**.

## Stack
- **Tauri 2** desktop shell (`src-tauri/`, Rust) + **React 19 / TypeScript / Vite** UI (`src/`)
- Editor: **TipTap 3** (ProseMirror). Custom nodes/extensions in `src/editor/`
- The same UI also runs as a **web app / PWA** (iPhone): `isTauri` in `src/lib/storage.ts` switches platform code

## Layout of the code
- `src/app/` — parts of App (split 2026-12-21, no behaviour change): `useDropboxSync` (connection + engine), `useNativeFrame`
  (iPhone frame, widgets data, notewell:// links), `reviewNotes`, `backupActions`, `AppDialogs`, `types`.
- `src/App.tsx` — app state (notes, notebooks, views), keyboard shortcuts, note actions. Layout comes from
  `useLayoutMode()` in `src/lib/viewport.ts` (width + device orientation; iOS heights are unreliable):
  phone (one pane: width < 600, or touch + landscape + width < 900 = iPhone Duo folded sideways) · tablet (list + note,
  sidebar drawer, icon rail when ≥ 820 wide: iPhone Duo unfolded, iPad) · wide (three columns, ≥ 1100).
  CSS classes `.is-compact`, `.is-phone`, `.is-tablet`, `.has-rail` in `styles.css`.
- `src/components/` — Sidebar, NoteList, EditorPane, Toolbar, KeyboardBar (formatting above the iPhone keyboard), NoteActions (long-press / right-click menu), Rail (unfolded-sideways icon column), MarginControl (`TextSizeMenu`: text size & margins in the note's ⋯ menu), SettingsDialog, TabBar, NoteWindow, QuickNote (Ctrl+Alt+N window), ShortcutsDialog, Menu (dropdowns/dialogs), Resizer
- `src/editor/` — LinkPreview + Embed nodes, SmartPaste (URL → card/player), Hashtags (#tag → tag), Shortcuts (Evernote keys), clipboardText (WhatsApp-friendly plain text on copy)
- `src/sync/` — Dropbox sync: `merge.ts` (pure rules, see tests idea below), `engine.ts` (pull/push/longpoll queue), `dropbox.ts` (API: native via Tauri commands, or fetch on web)
- `src/lib/gestures.ts` — edge-swipe (back / drawer), pull-to-sync, long-press; `src/lib/viewport.ts` — iPhone visible-area sizing; `src/lib/webUpdate.ts` — web update notice
- `src/lib/` — storage (load/save, desktop file vs browser IndexedDB), prefs (theme, copy style), keys (Ctrl vs ⌘ labels), util
- `src-tauri/src/lib.rs` — data file commands, link-preview page fetch, tray/menu bar, global shortcut, quick note window, close-to-tray, single instance
- `src-tauri/src/dropbox.rs` — Dropbox OAuth (PKCE, loopback http://localhost:53682/callback), token refresh, keychain storage, generic API request

## Decisions worth keeping
- Notes are one JSON file locally (`notewell-data.json` in the OS app-data dir); the **main window owns the data**. The quick-note window never writes the file; it sends notes to the main window via events.
- Dropbox layout: `/notes/<id>.json` per note + `/notebooks.json`. "Changed since sync" compares `updatedAt` **exactly** with the value recorded at last sync (`===`), never `<`/`>` — device clocks differ. Conflicts keep both versions ("(conflicted copy)").
- New installs create **no welcome note**, only a placeholder notebook (`placeholderNotebook`) that is dropped on first sync if Dropbox already has notebooks. `dedupeStarterNotebooks` merges duplicate "First Notebook"s from older versions into the oldest one (deterministic, no `updatedAt` change, so devices agree without conflicts).
- Icons: `app-icon.svg` (desktop, with margin + shadow) and `ios-icon.svg` (edge-to-edge for iPhone). Pen-nib design (2026-11-27): mint #45D6A4 → teal #0F8A86 top-to-bottom. Regenerate with `npx tauri icon app-icon.svg` and `npx tauri icon ios-icon.svg -o <tmp>` → copy into `public/icons/` (32x32 → favicon-32, 128x128@2x → icon-256, icon.png → icon-512); apple-touch-icon (180, edge-to-edge) → `src/assets/`. Mac menu bar: `src-tauri/icons/tray-template.png` (44×44 black template, source `tray-template.svg`) is separate — update it too.
- `npm run build` / `build:web` go through `scripts/vite-build.mjs`, which retries when Dropbox/antivirus briefly locks the output folder.
- Closing the main window hides it to the tray/menu bar; real quit goes through `quit_app` so the page saves first.
- Project folder lives in Dropbox: `node_modules`, `dist` are marked Dropbox-ignored by `scripts/dropbox-ignore.mjs` (preinstall). Rust build output goes outside the project via `scripts/tauri.mjs` (`npm run tauri ...`). Never build into the project folder.
- Web storage: IndexedDB stores `kv` (app data minus notes, key `notewell-meta`), `notes` (one entry per note; a save writes only
  notes whose object identity changed) and `images`. Older single-blob data (`notewell-data`) is migrated on load.
- Pictures (`src/lib/images.ts`, node `noteImage` in `src/editor/NoteImage.tsx`): the note holds only an id; the data URL lives
  on the device (desktop: files `<app data>/images/<id>.dataurl` + `images/pending.json` via `src-tauri/src/files.rs`, moved once
  from the old IndexedDB store; web: IndexedDB) and in Dropbox as `/images/<id>.dataurl` (text, because the Dropbox bridge only carries strings).
  Uploaded before notes; downloaded lazily when shown. List thumbnail = `nwimg:<id>`.
- Editor hands changes to App at most every 250 ms (`flush` in EditorPane; also on blur/hide/unmount and `notewell:flush-editor`).
  Outside changes (sync, quick note, restore) bump `rev` → content replaced in place, keeping cursor/keyboard (no remount).
- Star/pin change `updatedAt` by +1 ms so sync uploads them without reordering the list.
- Sync downloads/uploads 6 at a time (`pool` in engine.ts). Version history = Dropbox `files/list_revisions` + download `rev:<rev>`.
- Web link previews: Microlink API (desktop fetches pages natively). No preview (limit / blocked / offline) → simple card from
  the URL (`basicMeta`, status "basic"), retried for a full preview once per session.
- Tests: `npm test` (Vitest) — `lib/dates.test.ts`, `lib/search.test.ts`, `lib/findRefs.test.ts`, `lib/organize.test.ts`, `lib/reviewScan.test.ts`, `lib/reviewTags.test.ts`, `lib/reviewedNotes.test.ts`, `lib/unread.test.ts`, `lib/emoji.test.ts`, `lib/recognize.test.ts`, `lib/tabs.test.ts`, `sync/merge.test.ts`, `sync/engine.test.ts` (engine + picture store against a fake Dropbox / IndexedDB).
  Both GitHub workflows run them before releasing/publishing.
- Tags/stacks: `src/lib/organize.ts`. Renaming/deleting a tag also rewrites `#tag` in note text (else Hashtags re-adds it).
  Notebook `stack` is synced through notebooks.json (the notebooks merge signature includes it).
- Note links: inline node `noteLink` (`src/editor/NoteLink.ts`, `[[` via @tiptap/suggestion); App supplies the note list
  (`setNoteLinkSource`) and handles `notewell:open-note`; backlinks via `linkedNoteIds` (cached per content object).
- Raindrop.io (`src/lib/raindrop.ts`, `src-tauri/src/raindrop.rs`): personal "test token" pasted in Settings → Saved links,
  per device (desktop: keychain entry "raindrop", calls made natively; web: localStorage `notewell-raindrop-token`, direct
  fetch — Raindrop's API allows CORS). The `[[` list shows a "Saved links · Raindrop.io" group (debounced search, newest
  answer wins); picking one inserts a `linkPreview` with `raindropId` + `collection` (no Microlink fetch) and tags the bookmark
  `in-notewell` in Raindrop (`markInNotewell`; old "Notewell: <title>" note lines are removed whenever a bookmark is updated). Cards show "Also in <other notes>" via `notesWithBookmark`.
- Spell check English + Dutch: Windows/WebView2 only checks languages in its `spellcheck.dictionaries` pref, so
  `enable_spellcheck_languages` (lib.rs, start of `run()`) adds en-US + nl-NL to
  `%LOCALAPPDATA%\com.notewell.desktop\EBWebView\Default\Preferences` before any webview starts (Rust test included).
  BUT WebView2 only ever spell-checks ONE language (the environment Language) and prunes others from that pref, so on Windows
  the note body uses Notewell's own check instead: `src-tauri/src/spell.rs` (Windows ISpellChecker, en-US + nl-NL; a word is
  wrong only if wrong in all languages; COM on one worker thread) + `src/editor/NativeSpell.ts` (decorations, per-paragraph
  cache keyed by node, right-click menu with suggestions / Add to dictionary / Ignore). Browser spellcheck is off there.
  Windows needs each language's "Basic typing" feature installed (Dutch was missing on Justin's PC at first).
- Ctrl/⌘+A in a note selects text + title (title shown selected); copy/cut then add the title in bold (*Title* / <strong>). Verified on Windows with a test copy driven over WebView2 remote debugging (`--remote-debugging-port`).
  CAUTION: a test copy under another identifier still shares the Dropbox sign-in (keychain) and syncs — clean up test notes.
  Mac: `enable_mac_spellcheck` sets WebContinuousSpellCheckingEnabled + NSSpellChecker automaticallyIdentifiesLanguages;
  on Apple devices the note body has lang="" (`noteBodyAttributes`) so the language is detected per text.
- Desktop daily backups: `files::daily_backup` after each save → `<app data>/backups/notewell-YYYY-MM-DD.json`, newest 14 kept;
  Settings → "Show daily backups"; "Restore from backup" also accepts these plain data files.
- List bullets/numbers are drawn with `li::before` (numbers via `counter(list-item)`, so `start` works) and task items are
  block + absolutely placed checkbox, not flex. Native markers / flex items made WebKit (Mac app, iPhone) paint the selection
  over each item's first line (text looked dimmed on ⌘A). Test selection changes in real WebKit, not only Chromium.
- Review mode for saved links (`components/ReviewLinks.tsx`, sidebar "Review links" when Raindrop is connected): pages
  through Raindrop links without a `g/` tag (newest first, 50 per page), YouTube/Vimeo inline, others cover + Open. Fixed tag list
  in `src/lib/reviewTags.ts` (`g/` genre ≤2, `m/` mood ≤2, `k/` format ≤2, `t/` subject ≤2 (Kind was split 2026-12-01; old `k/<subject>` tags are read as subjects and re-saved as `t/`), `e/` energy, rating `★1`–`★5`, `s/sfx`, `s/mix`, `s/sync`, `x/not-for-review`
  (button "Not for review", X — one button since 2026-12-03; the older `x/not-useful` still counts as set aside)); saving replaces
  only scheme tags and keeps the link's other tags. On save the link moves (same PUT, `collection.$id`) to collection "Reviewed"
  (see "Reviewed links live in Notewell" below; the old AAA/Read split was removed 2026-12-05). Skips are per device (localStorage `notewell-review-skipped`).
  Rows (Genre/Mood/Format/Subject) are shown A–Z (energy stays low/mid/high) = built-in options + the user's own: any Raindrop tag with that prefix (`GET tags`) and "+" (inline
  field; Enter adds, stops propagation so it doesn't Save & next). Own options exist only as Raindrop tags — no other storage.
  Own options have a × → confirm → `DELETE tags {tags:[…]}` (no collection id = all) removes the tag from all links (raindrop_request supports DELETE).
- Review screen extras: Show = new / already tagged / all (+ collection, + Raindrop search box); progress line from one
  background pass (`lib/reviewScan.ts` `loadAllLinks`, session cache shared with Find references, kept current via
  `updateCachedLink`/`forgetCachedLinks`); duplicates by video id (`duplicateKey`) → "Keep this one" = `mergeDuplicates`
  (tags + notes merged, others → Raindrop Trash via DELETE raindrop/{id}); "Mark moment" (T) reads the player time over
  postMessage (`lib/playerControl.ts`, YouTube needs enablejsapi=1, no `origin` param) and writes "m:ss — " into the note; times in notes are
  chips that seek the player. Vimeo reports time as event `playProgress` (NOT `timeupdate` — that bug gave 0:00); on mark
  Vimeo is asked `getCurrentTime`. Verified in browser + Windows test copy (WebView2) 2026-12-01.
  Reading all links: Raindrop GETs retry 3× (`call` in raindrop.ts), one shared reqwest client (raindrop.rs), and
  `loadAllLinks` keeps pages already read so "Try again" in Find references continues where it stopped. "Reviewed this week" is per device (localStorage `notewell-review-week`).
- **Reviewed links live in Notewell** (2026-12-05, Justin: "Raindrop is just a bookmark saver"; `lib/reviewedNotes.ts`):
  Save & next → `saveReviewNotes` (App) creates/updates ONE note per link in notebook "Reviewed" (created when missing):
  YouTube/Spotify `embed` or `linkPreview` card, both with `raindropId` (identity: `findReviewNote`), then the description
  (typed, else the Raindrop note minus "Review: "/Notewell lines), note.tags = the link's own tags + review tags (no
  `in-notewell`/`x/*`), 5★ = starred. Re-review updates the same note (empty description keeps its text). In Raindrop the
  bookmark gets the tags + `in-notewell` and moves to collection "Reviewed" (`ensureCollection`, POST collection — added to
  raindrop.rs). AAA/Read are no longer used. "Not for review" = tag only, no note, not moved. Review screen offers a
  one-time "Add them as notes" for earlier-reviewed links without a note, plus every link in the old "AAA"
  collection, reviewed or not (Justin, 2026-12-06) (`loadAllLinks` + `collectionNames`; not moved in Raindrop).
  Links without a Raindrop cover (often Vimeo / plain sites) get a picture in the background (`fillReviewThumbs`, 4 at a
  time): Vimeo oEmbed `thumbnail_url`, else `fetchLinkMeta` image → card `image` + note thumb (`withCardImage`).
- Find references (`components/FindReferences.tsx`, `lib/findRefs.ts`): searches the **Reviewed notes** (`reviewedAsLinks`
  turns notes into Bookmark-shaped links; ids = raindropId, negative when none) — instant, offline, phone. Same filters (OR
  within a row, AND across rows, min rating, extras, words); "Open note"; "Create note" → new note with cards.
- Notes: search filters (`NoteFilter`: notebook / tag / edited since) in the note list's filter menu + chips. Reminders:
  `Note.remindAt` (synced; in merge `sameContent` + threeWay), Reminders view (`View` kind "reminders"), red due count in
  the sidebar, bell on cards, a notice with Open when due (once per reminder per session). Audio clips: node `noteAudio`
  (`editor/NoteAudio.tsx`), stored/synced exactly like pictures (lib/images.ts), max 25 MB each.
- Drag to reorder (`editor/BlockDrag.ts`): pointer events only (HTML5 drag-and-drop sticks in the desktop apps). Grip
  (`.block-handle`, fixed, on body) left of the hovered block or innermost list item. **Off on touch screens** (phone web
  app; Justin found it too fiddly, 2026-12-03) — `place()` never shows the grip when `(hover: none)`; Alt+Shift+↑/↓ still works. List items move among items of the same kind (sub-items go along); dropped between plain blocks they become
  a new list; a list's last item takes the list with it. Collapsed heading = whole section moves. Alt+Shift+↑/↓ = move one place.
  Drop place: all landing gaps are measured once at drag start (`collectGaps`) and the nearest by height wins (`pickGap`); ties at a list's edge are decided by indent vs. the item's own left edge (pointer minus
  grab offset), with stickiness (8px) so the line doesn't flicker. Was "block under the pointer" per move → jumped (Justin,
  2026-12-03). Sortable feel (2026-12-03, "not refined"): the dragged block lifts and follows the pointer; siblings (same
  list / top level) slide by the block's step; the green line only shows for moves into another list / out of a list.
  Gaps right before/after the block are `stay` gaps (drop = no change). ALL drag visuals go in a temporary <style> with
  `:nth-child` selectors (`selectorFor`): ProseMirror undoes style/class changes made directly on its DOM. Positions are
  measured once at drag start; scrolling is accounted for by the scroll delta, never by re-measuring (transforms would skew it).
  On touch screens the drag plugin isn't created at all (its touch code was removed 2026-12-08).
- Collapsible sections (`editor/FoldSections.ts`): heading attr `collapsed` (saved + synced, `data-collapsed`); section =
  top-level blocks up to the next heading of same/higher level, hidden by node decorations (`.is-folded`). Chevron widget in
  the heading's left margin (grip sits further left on headings). Cursor landing inside a folded section opens it
  (appendTransaction, not on select-all).
- YouTube in the desktop apps goes through `public/player.html` on the web site (`framedSrc` in lib/playerControl.ts):
  the Mac app (tauri://localhost) sends no Referer → YouTube "Error 153". The page relays postMessage both ways, so
  Mark moment / seeking work unchanged. Web app embeds YouTube directly.
- "/" menu (`editor/SlashMenu.ts`, @tiptap/suggestion char "/", only at line start or after a space, not in code
  blocks): picture/audio/web link go through window event `notewell:insert` → EditorPane; "Link to note" types "[[".
- Tables (`editor/TableTools.ts`): TableKit, `resizable: false`; floating `.table-bar` (+/− row/column, header, delete)
  sits in 40px kept free above every table (so it never covers text). Markdown export = pipe table; plain-text copy =
  "a | b" per row. Insert menu + "/" → 3×3 with header row.
- Quick switcher (`components/QuickSwitcher.tsx`): Ctrl/⌘+O; words must all appear in the title (accent-insensitive),
  title-start matches first, then newest; empty = 12 most recently edited.
- Tooltips (`lib/tooltips.ts`, installed in main.tsx, mouse devices only): on first hover an element's `title` moves to
  `data-tip` and a quick custom tooltip shows it; "Label (Ctrl+B)" → shortcut drawn as a key. Needed because WKWebView
  (Mac app) shows no title tooltips. The toolbar re-renders its buttons on editor updates, so a new element with the same
  data-tip counts as the same button (else the countdown restarted forever).
- Ticked items to the bottom (`editor/CheckedToBottom.ts`, pref `checkedToBottom`, Settings → Checklists): only on a single
  tick/untick step. Ticking stamps every item without a place with `homeIndex`, fitted between known places (fractions),
  so lists ticked before the setting existed work too (Justin, 2026-12-04); unticking reinserts by that order;
  stamps cleared when nothing is ticked. Items ticked before stamping can't know their old place (go after the unticked ones). Keyboard tick keeps the cursor in the item.
- Drag grab area: the whole margin left of a block (from the note column's edge to the text), grip icon at its right end.
  Press without moving (<4px) = click → cursor to the start of that block (as clicking the margin did before).
- Emoji (desktop, 2026-12-09): ":" + two letters suggests emoji (`editor/EmojiSuggest.ts`, @tiptap/suggestion, not on
  touch screens; ":" must start a word, so 10:30 / https: / ":)" don't trigger it) and a toolbar picker
  (`components/EmojiPicker.tsx`: search, recently used, 9 groups). Data `src/editor/emojiData.json` (1870 emoji ≤ 15.0,
  names + emojilib search words) made by `node scripts/make-emoji-data.mjs` (devDependencies unicode-emoji-json +
  emojilib), loaded on first use (`lib/emoji.ts`); recent = localStorage `notewell-emoji-recent`.
  Smileys + space become emoji (`EMOTICONS` in EmojiSuggest.ts: :) :D ;) :( :P <3 (Y) …), InputRule, only as a
  word of its own and not in code; Backspace right after undoes it.
- Rarely opened screens load on demand (`lazy` in App.tsx: ShortcutsDialog, QuickSwitcher, DropboxCodeDialog,
  HistoryDialog, ReviewLinks, ReminderDialog, FindReferences; inside one `<Suspense fallback={null}>`); pdf.js too.
  The rest of the 1 MB bundle is React, TipTap/ProseMirror and the app itself (measured 2026-12-08).
- Safety net: `components/ErrorBoundary.tsx` around the whole app (main.tsx) and around the open note (App.tsx).
- Window keystroke tests: don't send keystrokes to the desktop app with SendKeys — they can land in the user's active window. Use the browser preview for UI/key tests.

- Batch of 2026-12-05 (Evernote/Notion/Obsidian ideas):
  - Search (`lib/search.ts`): `parseSearch` → words (accent-insensitive, "quoted"), `tag:` (also matches `tag/…`),
    `notebook:`/`nb:`, `is:starred|pinned|reminder`; `matchesSearch` also looks in PDF text (`attachmentText`). In the note:
    `editor/SearchHighlight.ts` (per-word hits, current one) + `components/SearchMatchBar.tsx` (F3 / Ctrl+G, Shift = back).
  - Templates (`lib/templates.ts`): notebook "Templates" (created on first "Save as template"); New ▾ → From template;
    `{{date}}` `{{time}}` `{{weekday}}` filled on create.
  - Outline (`components/OutlinePanel.tsx`, pref `showOutline`, Ctrl/⌘+Shift+U; Shift+L is code block), hidden in compact layouts and the side pane.
  - Word count (`editor/WordCount.tsx`, footer). Focus mode dims other top-level blocks (`editor/FocusDim.ts`, class `has-cursor`).
  - Toggle blocks: @tiptap/extension-details (`editor/Toggle.ts`, `persist: true`, new ones start open).
  - Dates (`editor/DateChip.ts` + `lib/dates.ts`): "@" suggestion (English + Dutch words, day-first/month-first from the
    device locale), inline atom `dateChip` {date: "YYYY-MM-DD"}; click → change / "Remind me that day" (event
    `notewell:remind-on` → App sets the open note's reminder at 9:00) / back to text.
  - Side by side (desktop, layout "wide" only): App `sideId` → second `EditorPane` with `onCloseSide` (class `is-side`).
    Global editor events (`notewell:insert`) go to the pane holding the focus; focus-editor/tags only to the main pane.
    Opened from the note's right-click menu or Shift+click on a note link (`notewell:open-note-side`).
  - Files (`editor/NoteFile.tsx`, node `noteFile` {id,name,size,mime,text}): stored/synced like pictures (`imageIds` includes
    it), max 25 MB; any dropped/pasted/picked file that isn't a picture or audio. PDFs: text via pdfjs-dist (legacy build,
    loaded only when a PDF is added; first 20k chars in attr `text`), inline preview (iframe of a blob URL). Desktop
    Open/Save = Rust `attachment_file` (cache folder + system default app, or Downloads + reveal); web = new tab / share sheet.
  - Share (`lib/share.ts`, note ⋯ → Share): share sheet (text), copy as text, email (mailto, body cut at 1800 chars), save as a
    stand-alone .html page (pictures inlined, cards → links, attachments named only). No hosted "public link" (would need
    Dropbox `sharing.write` scope + re-sign-in, and Dropbox shows .html as a download, not a page).
- Look (2026-12-08, from the design canvas "Notewell — interface concept"; Evernote layout + Apple HIG calm): accent = logo
  teal (`--green` keeps its name: light #0d7c78, dark #1a9a93); three layers — light: sidebar #eeefee · list #f7f7f6 ·
  note #fff; dark: sidebar #262629 · list #1e1e21 · note #151517 (darkest, so the note stands out). Sidebar is LIGHT in
  light mode now: use `--sb-strong` / `--sb-active-text` / `--sb-hover-2`, never hard-coded #fff in sidebar/rail CSS.
  Selected note = soft teal + 3px teal bar. Type: list titles 14, snippets 13, meta 12, note title 28/700, body 16.
  Light/dark toggle = sun/moon button in the sidebar footer (`ThemeToggle`, sets light/dark; Settings → Theme keeps System).
  Accent colour (2026-12-17, Justin: teal felt "a bit neon"): pref `accent` (per device) = teal (default) / green / harbour / pine
  (`ACCENTS` in prefs.ts) → `html[data-accent]`, styles.css overrides --green/-hover/-soft, --focus-ring, --link, --sb-active(-text)
  for light and dark. Settings → Accent colour; iPhone: native Settings sheet picker (action "accent"). The logo keeps its own colours.
- Touch layouts (phone + unfolded list), Apple style (2026-12-08): note list = nav row (menu · filter · sort), large title
  (34), search field (`onSearch`), inset grouped sections (`groupLabel`: Pinned / Today / Yesterday / Previous 7 / 30 days /
  month / year; "Notes" when sorted by title), bottom bar (count · sync status, compose) — the floating + button is gone.
  Open note on a phone: top bar back · star · share · more; meta line under the title (notebook picker · "10h" · #tags);
  bottom bar checklist · Aa (shows the formatting toolbar) · attach (Picture / File / Audio / Web link) · tags (shows the
  tag row) · new note. Both bottom bars hide while the keyboard is open (KeyboardBar takes over).
- **iPhone app via AltStore** (2026-12-08; no paid Apple account): `.github/workflows/ios.yml` builds an UNSIGNED Tauri iOS
  app on the `xcode-27` runner ONLY (Justin, 2026-12-08: "only use xcode 27 machines" — never fall back to macos-latest,
  which only had the iOS 26.5 SDK; the iPhone Duo side toolbars need iOS 27). GitHub's xcode-27 machines are often busy
  (jobs cancelled after 15 min "not acquired"), so the job runs on Justin's MacBook as a self-hosted runner
  (labels self-hosted, macOS, xcode-27; setup docs/mac-build-runner.md). Run workflow → runner "github" = hosted backup.
  The "Pick Xcode 27" step sets DEVELOPER_DIR (no sudo) and fails when the machine has no Xcode 27 (`tauri ios init` + `tauri icon ios-icon.svg` + `tauri ios build --no-sign`; `gen/` is not committed)
  and uploads `Notewell.ipa` + `altstore.json` (`scripts/altstore-source.mjs`) to release **`ios`** (pre-release, so the
  desktop updater's "latest" is never it). Version 1.0.<run>. AltStore source:
  https://github.com/justinwelgraven/notewell/releases/download/ios/altstore.json — AltStore signs with the free Apple ID and
  refreshes every 7 days. The shell only hosts the page: `isNativeIOS` (storage.ts) makes `isTauri` false, so it runs exactly
  like the web app (IndexedDB, fetch, Dropbox paste-code sign-in via `isHomeScreenApp`), no service worker / web update notice.
  Rust: mobile `run()` = opener only; window/tray/quick-note code is `#[cfg(desktop)]`; keyring is a common dep (iOS Keychain).
  Capabilities: `default.json` is desktop-only (`platforms`), `mobile.json` + `tauri.ios.conf.json` for iOS; CI deletes
  default.json before the iOS build. Since 2026-12-28 only by hand (Run workflow), not on push.
- **iPhone install without AltStore** (2026-12-28; Justin: AltServer is unstable, no paid account): `.github/workflows/iphone-install.yml` +
  `scripts/ios-install.mjs` on the MacBook: build signed with Xcode's free Personal Team (`tauri ios build --export-method debugging`,
  automatic signing) → `devicectl device install app`. **A new version goes to the iPhone ONLY when Justin asks** (2026-12-28): `gh workflow run iphone-install.yml --ref main`; no iOS
  workflow runs on push, so a push no longer shows Swift / iOS compile errors. Twice a day a check renews after 3 days (signature lasts 7) by rebuilding
  the commit that is on the phone (state.json), never newer code; phone not reachable
  = no error, next run tries again. First run by hand (`workflow_dispatch`; keychain prompt). Same bundle id as AltStore's re-signed app
  (`com.notewell.desktop.<team>`), so it installs over it and keeps the data; App Group `group.com.notewell.desktop.<team>` via env NOTEWELL_TEAM /
  NOTEWELL_GROUP in add-ios-widgets.rb (retry without it if Apple refuses). Logs are PUBLIC: print only through `say` (hides team, device, e-mail).
  Version 1.1.<run>. The AltStore release (ios.yml) still runs as fallback; remove it once this has proven itself. NOT yet run on a real phone.
- **iPhone Duo**: handled by the native frame (iOS places the status bar and puts the toolbars on the side itself).
  The Safari Home Screen workarounds for the Duo (side status strip `side-status`, side toolbar column `side-controls`,
  `duo-outer`, `duoDisplay()`) were removed on 2026-12-08 (Justin: done with the Home Screen version). iPhone app extras
  (`src-tauri/src/ios.rs`): no page bounce, `ios_set_theme` (light / dark / system), pending notewell:// links.
- **Native iPhone frame** (2026-12-08, Justin chose "native frame, web editor"): `src-tauri/native-ios` = Tauri iOS plugin
  `notewell-native` (Swift, `ios/Sources/NotewellNativePlugin.swift`): on `start` it replaces the window's root with a
  SwiftUI `NavigationSplitView` — native sidebar (places/notebooks/tags/tools), inset-grouped note list (sections,
  swipe + context menus, `.searchable`, pull to sync, bottom bar with status + compose) and system toolbars around the
  page, which only shows the open note (`html.native-shell` hides the page's bars). iOS lays the toolbars out itself
  (iPhone Duo: on the side). The web view is kept in the window (1×1 "keeper") when the editor column isn't shown, so
  it keeps running. Page ⇄ frame: `src/lib/nativeShell.ts` — App pushes rows/places/selection (`pushNative`, deduped)
  and handles actions (select, place, tool, search, new, star, pin, trash, restore, duplicate, template, reminder,
  history, sync, settings); editor actions (checklist, textStyle, attach, tags, share) go to EditorPane via
  `notewell:native-cmd`. Attach opens the page's own menu (file pickers need a tap in the page); share uses the native
  share sheet (`share` command). Requires iOS 17. Settings = the page's sidebar drawer.
  Native feel, same editor engine (Justin chose this over a Swift editor rewrite, 2026-12-08): the formatting bar above the
  keyboard is WKContentView's `inputAccessoryView` (`KeyboardBar` in the Swift plugin). Since 2026-12-23 (Justin: "more like"
  Evernote's) it's a full-width strip, shown whenever the keyboard is open (before: only with text selected): one swipeable
  row — undo, + (insert menu), B, I, picture, text colour, highlight, lists, style, underline, strike, indent, redo — with a
  fixed hide-keyboard button at the right (at the screen's edge, ignoring the Duo's side-column safe area). The page sends `format` (cursor state; `editing` false = cursor in the title or a
  tag field → buttons off) and runs `fmt` actions (`runFormat` in EditorPane, also "color:#hex" / "highlight:#hex"); the
  page's .kb-bar is hidden.
  Text sizes: the frame shortens the page for the keyboard, so `orientation: landscape` media rules match while typing.
  Don't let those set sizes in the native app (title shrank 28 → 24); `layoutMode` there only changes with the width. Haptics: native actions + `haptic` command
  (checkbox ticks). List: swipe right = pin, left = delete/star (full swipe), ContentUnavailableView when empty.
  App sends rows / places / selection as separate updates (pushNative dedupes per shape; rows wait 400 ms while typing).
  Plugin permissions: every new Swift command goes in build.rs COMMANDS + permissions/default.toml; the page's
  addPluginListener needs `allow-listeners` (registerListener / remove_listener). Links: `openExternal` uses the opener
  plugin in the iPhone app; YouTube goes through player.html there too (Error 153). Settings → bottom shows
  "native frame: on / failed: …".
  CI: a commit message containing the skip-iOS marker skips the build — don't write it in messages that only mention it.
  Native extras (2026-12-08 batch): pickers in Swift (`Attacher`: photo library → JPEG ≤2560 px, camera, Files, audio
  files, web link) → action "files" with JSON text → EditorPane `insertPicked` (same insert paths as drop/paste);
  camera/mic texts in `src-tauri/Info.ios.plist` (merged by Tauri; Camera only offered when the key exists).
  Sidebar sections (Notebooks, Tags, Saved Links, More) fold with `Section(isExpanded:)`; folded ones kept in @AppStorage
  `notewell-sidebar-collapsed` (2026-12-21). Tag sheet (`TagSheet`, action "setTags"), Settings sheet (`SettingsSheet`: theme, checklists, copying, sync; the page
  drawer for Dropbox/Raindrop/backups), long-press note preview (`NotePreview`), list thumbnails for the note's own
  pictures (`lib/nativeThumbs.ts`, 120 px JPEG data URLs), reopen last list/note (localStorage `notewell-native-last`,
  action "column"), note text follows iOS text size (`applyDynamicType`, --dyn-scale), tap on a link opens it
  (touchend, no editor focus).
  Widgets (2026-12-08/09, `src-tauri/native-ios/widgets/NotewellWidgets.swift`, added to the CI-generated Xcode project
  by `scripts/add-ios-widgets.rb` + `xcodegen generate`; if that build fails the workflow builds once more without the
  extensions): "Latest Notes" (small / medium / large: newest notes, counts, buttons), "Notewell + New Note" (medium,
  two tiles), "Quick Note" (small, medium with 4 buttons, Lock Screen). Note data: App sends `widgetJson` (2 s after
  changes) → Swift `writeWidgetData` → UserDefaults of the App Group (id from Info.plist `ALTAppGroups`, which AltStore
  writes; default group.com.notewell.desktop) + `WidgetCenter.reloadAllTimelines`. The group entitlement is put on the
  .ipa by `scripts/ios-app-group.sh` (ad-hoc codesign of the app + widget extension; AltStore keeps it when re-signing);
  without it the widget shows "Open Notewell…". Untested on a device as of 2026-12-09.
  Modern look (2026-12-21): header with the Notewell mark + round compose button, the Settings accent colour (widgetJson
  `accentLight`/`accentDark` from ACCENTS; Quick/Pair widgets read it too), counts as capsules, pinned = accent bar, large size
  has search/checklist/new in the header; accent parts `.widgetAccentable()` for tinted/clear Home Screens; Lock Screen inline.
  Links `notewell://new|checklist|search|open|note?id=|save?…` (CFBundleURLTypes in Info.ios.plist): the Tauri side did
  NOT deliver them on iOS (Justin: "New note" reopened the last note), so the Swift plugin wraps the app delegate's
  `application:openURL:options:` and the scene delegate's `scene:openURLContexts:` (`installLinkHandlers`, forwarding to
  the originals), plus the quick-action handlers. Links before the page started the frame go back in `start`'s answer
  (`startLinks`), later ones as action "link". App `openFromLink`: waits for the notes to load, ignores a repeat within
  3 s (Rust `RunEvent::Opened` → `pending_urls` may deliver the same link), skips "reopen last note" when a link opened
  the app, and re-measures the layout afterwards.
- **Save to Notewell → "Unread"** (2026-12-09): `notewell://save?url=…&title=…` → App `saveToUnread` (`lib/unread.ts`:
  notebook "Unread" created when missing, title + linkPreview card / embed, same page = open the earlier note,
  `samePage` ignores www / slash / #). Sources: iPhone share extension (`src-tauri/native-ios/share/
  ShareViewController.swift`, opens the link through the responder chain, calling the application's
  openURL:options:completionHandler: via the ObjC runtime — Xcode 27 REFUSES extensions built with
  APPLICATION_EXTENSION_API_ONLY=NO (that broke build 1.0.41 → fallback without any extension); added by
  scripts/add-ios-widgets.rb with the widgets; CI falls back to widgets-only, then to no extensions) and, on the computer, a bookmarklet (README) → desktop app:
  `tauri-plugin-deep-link` (scheme in tauri.conf.json plugins.deep-link; Windows `register("notewell")` at start,
  link arrives as an argument → single-instance callback / std::env::args; Mac `RunEvent::Opened`). Links wait in
  `links::PendingUrls` (src-tauri/src/links.rs, shared with iOS) until the page calls `pending_urls`.
- **Text recognition** (2026-12-16, ideas from Harbor Notes; `src/lib/recognize.ts`): on the device only.
  Pictures: `noteImage` attr `text` (null = not read yet, "" = no text) filled by NoteImageView when the picture is shown on a
  device that can (desktop: Rust `ocr::ocr_image` — Windows.Media.Ocr / Apple Vision via objc2-vision; iPhone: Swift
  `ocr`), saved as a QUIET change. Scanned PDFs (no text layer): first 20 pages rendered with pdf.js + OCR on insert.
  iPhone Scan Document (VisionKit, `Recognition.swift`): pages → pictures with `text` already set (PickedFile.text).
  Audio: `noteAudio` attr `transcript`, "Transcribe" button (iPhone only: Swift `transcribe`, SFSpeechRecognizer on device,
  en-US / nl-NL, NSSpeechRecognitionUsageDescription in Info.ios.plist). `attachmentText` (search) includes both;
  `attachmentHit` (lib/search.ts) → note list / native rows show "In a picture: …" when words are only in an attachment.
  QUIET changes (`editor/quiet.ts`, meta `notewell:quiet`, also LinkPreview metadata): EditorPane saves them with
  updatedAt + 1 ms so the note doesn't jump to the top of the list, and they aren't undo steps.
  Readable copy (`lib/readable.ts`, @mozilla/readability, lazy): Save to Notewell → page fetched natively (desktop
  `fetch_page`, iPhone Swift `webpage`; web app can't, CORS) → closed toggle "Readable copy · N min read" under the card,
  text only, "#word" defused with a word joiner (else Hashtags would tag the note). Swift commands must also be in
  native-ios build.rs COMMANDS + permissions/default.toml (allow-ocr, allow-transcribe, allow-webpage).
  The Windows/Mac OCR Rust code and the Swift code could not be compiled in the cloud container (no Apple/Windows targets):
  the CI build is the check (all three compiled 2026-12-17). Windows OCR: display languages first, else any installed OCR
  language, else a clear error. Pictures show a "Text" button (panel: text, Copy, Read again, or the error) so OCR is visible.
- Tags bar under a note (2026-12-17, Justin: "not always the same size"): a desktop window narrower than 1100 got the
  tablet layout and with it the phone tags bar (hidden, small chips, 28px × targets). The phone styles are now inside
  `@media (pointer: coarse)` and `is-collapsed` needs a coarse pointer too, so mouse devices always get the 44px desktop bar.
- Quick note keys (2026-12-17): save and close = Ctrl/⌘+S or Esc, both caught in the CAPTURE phase (the editor eats
  Ctrl+Enter — tick / line break — and Esc). Esc is left alone while a suggestion list (.nl-pop) or menu (.dropdown-panel) is open.
- **Code review fixes (2026-12-21):**
  - Damaged notes file: `files::load_notes` checks it, sets a bad one aside (`notewell-data.damaged-<secs>.json`) and uses .bak, else the
    newest readable daily backup; `loadNotice` → toast. Files are fsynced before the rename (`write_synced`).
  - Sync: notebooks upload BEFORE notes; a note in an unknown notebook is left alone (only a deleted one → default). An unreadable
    file in Dropbox is skipped (`kind: "damaged"`: the local version is uploaded over it). One retry timer. A refused picture doesn't
    block notes. Any code that creates a notebook must set `notebooksUpdatedAt` (saveToUnread didn't).
  - The picture upload list is only changed through `changePending` (serialized; two at once lost new pictures).
  - Unused pictures / files: `cleanUpPictures` after a full sync (every 6 h): unused for 30 days → deleted in Dropbox + here
    (dates in images/unused.json, web: kv `images-unused`). Not in quick reach of undo / history older than that.
  - Reminders are system notifications: App sends upcoming ones (`upcoming`) → desktop `reminders.rs` (thread, checks every 10 s;
    tauri-plugin-notification; silent when the main window has the focus), iPhone `ReminderAlerts` (UNUserNotificationCenter,
    local = no paid account needed; tap opens the note). Notifications on Mac / iPhone / Windows not yet seen on a real device.
  - CSP in tauri.conf.json (desktop + iPhone). New embed providers or outside scripts need a line there (frame-src / connect-src);
    `dangerousDisableAssetCspModification: ["style-src"]` because Tauri's nonces would switch off inline styles (BlockDrag, TipTap).
  - ios.yml: when the widgets / share extension don't compile the app is still published, but the run turns red.
- Dragging files in (2026-12-17): Tauri's own drop handler swallowed OS file drops, so the main window has
  `"dragDropEnabled": false` (tauri.conf.json) and the quick note `.disable_drag_drop_handler()` → plain HTML drag and drop:
  on the text = SmartPaste.handleDrop (at that place), elsewhere on the note = EditorPane `onPaneDrop` (at the end, dashed
  outline while over); main.tsx prevents a file dropped outside a note from opening in the window.

- **Desktop round of 2026-12-28 (Justin, after Apple Notes / Harbor / Evernote):**
  - Note list = separate cards (`--cards-bg` / `--card-bg`), selected one outlined, date headings (pref `groupNotes`, not in Reminders),
    "+" in the header. A card is a grid: title + 2 text lines, picture beside them (60, equally tall), bottom line = date · notebook, reminder at the right end.
  - Tabs (layout "wide"): `lib/tabs.ts` (pure rules, tested), `app/useTabs.ts`, `components/TabBar.tsx`. The active tab IS `selectedId`: picking a note
    replaces the active tab's note (or goes to its tab); `openInTab` adds one (Ctrl/⌘+click, middle-click, right-click menu). "+" = an empty tab (`blank`, `NewTab.tsx`: search, recent notes, New note); the next note picked anywhere lands in it. Ctrl+T (new tab; strikethrough is Ctrl+Shift+S since 2026-12-28), Ctrl+Tab, Ctrl+W.
    With 2+ tabs, switching notebook / searching keeps the open note. Saved in localStorage `notewell-tabs` (pref `reopenTabs`). Scroll place per note: `scrolledTo` in EditorPane.
  - Note in its own window (double-click in the list or on a tab): `lib/noteWindow.ts` (messages), `app/useNoteWindows.ts` (main side), `components/NoteWindow.tsx`;
    Rust `open_note_window`, label `note-<id>`, capability "note-*". It never saves: patches go to the main window with a `seq`, which echoes the note back;
    the window ignores echoes older than its own last change. Quit closes these windows before the main one. In a browser it runs over a BroadcastChannel (`?note=<id>`), which is how it's tested.
  - Settings = `components/SettingsDialog.tsx` (window with sections; Ctrl+, or the top-left button; full screen on phones; also opened by the iPhone app's Settings sheet). New settings go there, as `Switch` / `Row`.
  - Sidebar can be hidden (F9, pref `showSidebar`; the search field then sits in the note list, same `searchRef`). Its text is 1px smaller on desktop. Find references / Review links sit above Trash. The "N" icon follows the accent.
  - Expand button = last in the note's top bar, tabs stay visible in focus mode, so it never moves. "Text size & margins" is in the note's ⋯ menu (`TextSizeMenu`).
  - **Sizes (design check, desktop; last block of styles.css, approved by Justin):** text 12 · 13 · 14 · 16 · 20 · 28 (`--fs-*`); icons 12 (arrows, ×) and 16 —
    `Icon` adds `icon-sm` / `icon-md` and CSS sets the drawn size, so the `size` prop only picks the class on desktop; controls 32 high (24 inside one, 28 small buttons);
    corners 6 / 10 / round; spacing in 4s; header row of all three columns = `--bar` (48). Text edges: sidebar icons x 20, list title = date headings = card text.
    Filled buttons use `--green-fill` (white text ≥ 4.5:1 in dark mode too), small grey text `--text-3` / `--sb-muted` ≥ 4.5:1. New desktop UI: use these, no in-between sizes.
  - Don't write `useEffect(() => el.scrollTo(…))`: newer Chromium returns a promise there and React crashes on cleanup.

## Releasing
- Git repo lives on the Windows PC only (`.git` is Dropbox-ignored). Commit + `git push` to `main` = release:
  GitHub Actions builds/signs Mac + Windows as `v0.1.<run>` (auto-update via `tauri-plugin-updater`, `latest.json` on GitHub releases),
  GitHub Pages (.github/workflows/web.yml) publishes the web app at https://justinwelgraven.github.io/notewell/.
  [web only] in the commit message skips the desktop release. Signing key: `notewell.key` in the project folder (Dropbox) or `~/.tauri/` (loaded by `scripts/tauri.mjs`; `*.key` is git-ignored — never commit it; GitHub secret `TAURI_SIGNING_PRIVATE_KEY`).
- Updater endpoint in `src-tauri/tauri.conf.json` → `plugins.updater.endpoints` (GitHub user/repo).

## Current state (2026-12-05)
- Latest desktop release **v0.1.71** (Windows + Mac, auto-update), web app published with every push (Settings → bottom shows
  the build). Check the newest with `releases/latest/download/latest.json`, not memory.
- Desktop release (build.yml): the Mac app is built on Justin's MacBook (self-hosted runner `[self-hosted, macOS]`, the
  same one as the iPhone app; jobs take turns) since 2026-12-09; Windows stays on GitHub (`windows-latest`). Run workflow
  → mac_runner "github" builds the Mac app on a GitHub Mac instead (those were often busy: cancelled after 15 min
  "not acquired"). The MacBook must be on and awake for a release to finish.
- Justin uses: Windows PC (desktop app), MacBook, **iPhone Duo** (foldable) with the **native iPhone app** from AltStore
  (since 2026-12-08; the Safari Home Screen version is no longer used). The iPhone work was developed on branch
  `ios-app` and merged into main on 2026-12-09; iOS builds run on the self-hosted Mac runner, only when started by hand (since 2026-12-28).
- Desktop: one-row toolbar (font choice removed; text size / align / indent in ⋯ More), "Text size & margins" panel, right-click note menu.
- Web/iPhone: phone + unfolded layouts, keyboard formatting bar, edge-swipe, pull-to-sync, long-press menu, icon rail, sync line,
  Dropbox sign-in by pasting a code in the Home Screen app, "new version → Reload" notice, note text 15px / 14.5px.
- **Old issue (iPhone Duo, Home Screen app; that version is no longer maintained, the native app replaced it):** after rotating while unfolded, iOS shrinks the app's window by 82pt (= safe-area top,
  subtracted twice) and clips anything below it: an empty band at the bottom. Readings in that state: inner/client/visual/svh/dvh 869,
  vh/lvh 951, screen 466×678, safe top 82 / bottom 34. Tried and **didn't work**: sizing to lvh (content clipped), auto-reload (still
  stale + flashing), remembered heights, status bar `black` (the Duo then put the app's top under the status-bar icons with inset 0).
  Now: `black-translucent` + safe-area insets + `.status-scrim` (dark strip behind the status bar). Fold/unfold or reopening resets it.
  Also tried (2026-11-26) and **didn't work**: rewriting the viewport meta after rotating to make WebKit recalculate (Justin:
  "still there"). Conclusion: an iOS bug in the Home Screen web view; not fixable from the page — don't retry these.
- Sync merges notes edited on two devices (`src/sync/threeWay.ts`, base = last-synced Dropbox revision); pulls immediately on
  visibility/focus/online. Merge cases were tested in the browser, not yet with two real devices.
- Phone, keyboard open: the note's top bar (`.ep-topbar`) is hidden so the text gets ~2 more lines (Justin, folded Duo,
  2026-12-03); the safe-area top inset moves to `.ep-scroll`. The kb-bar has 1px vertical padding. iOS's own ↑ ↓ ✓ bar
  above the keyboard can't be removed from a web page.
- Keyboard opening (viewport.ts `trackVisibleViewport`): readings are applied once they settle (120 ms quiet / 450 ms
  max), not on every visualViewport event (that resized the app 4× per keyboard slide = "jumps around", Justin 2026-12-03).
  Keyboard closing and offset-only moves apply at once. The tapped line's screen y (touchend) is restored after the bars
  swap (`placeCaret`, clamped to the visible note); tested with a fake visualViewport in Chromium, not on a real Duo.
- iPhone touch targets: 44 pt height in compact layouts (toolbar buttons stay 36 wide so the toolbar keeps to two rows on a phone).
- GitHub's unauthenticated API is rate-limited (60/h): check releases via `releases/latest/download/latest.json` and the live site
  instead of polling `api.github.com`.

## Commands
- `npm install` (once per computer) · `npm run tauri dev` · `npm run tauri build` · `npm run build:web` (web app → `web/`)
- Type-check: `npx tsc --noEmit -p .`
