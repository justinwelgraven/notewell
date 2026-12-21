import { fromIso } from "./lib/dates";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppData, Note, NoteFilter, SortMode, View } from "./types";
import { isNativeIOS, isTauri, loadData, loadNotice, onAppClose, openQuickNote, saveData } from "./lib/storage";
import { listen } from "@tauri-apps/api/event";
import { Resizer, useStoredNumber } from "./components/Resizer";
import { docText, findThumb, relativeDate, seedData, uid } from "./lib/util";
import { nativeThumb, onNativeThumbs } from "./lib/nativeThumbs";
import { applyDynamicType, pushNative, startLinks, startNative, type NativeAction, type NativePlace, type NativeRow, type UpcomingReminder } from "./lib/nativeShell";
import Sidebar from "./components/Sidebar";
import NoteList, { groupLabel } from "./components/NoteList";
import EditorPane from "./components/EditorPane";
import { ConfirmDialog, PromptDialog } from "./components/Menu";
import { Icon } from "./components/Icon";
import { SyncEngine, type SyncStatus } from "./sync/engine";
import {
  completeWebSignIn,
  connectDropbox,
  disconnectDropbox,
  dropboxStatus,
  finishWebSignInWithCode,
  NEEDS_CODE,
  cancelCodeSignIn,
  pendingCodeSignIn,
  restoreWebAuth,
  type DropboxStatus,
} from "./sync/dropbox";
import { dedupeStarterNotebooks, removeNotes } from "./sync/merge";
import NoteActions from "./components/NoteActions";
import Rail from "./components/Rail";
import { syncLabel } from "./components/Sidebar";
import { checkForUpdate, type AvailableUpdate } from "./lib/updater";
import { watchWebUpdates } from "./lib/webUpdate";
import { setNativeKeyboard, useLayoutMode } from "./lib/viewport";
import { saveFile } from "./lib/storage";
import { makeBackup, makeMarkdown, restoreBackup } from "./lib/backup";
import type { BackupUi } from "./components/Sidebar";
import { collectionNames, markInNotewell, type Bookmark } from "./lib/raindrop";
import ErrorBoundary from "./components/ErrorBoundary";
// Screens and dialogs that are opened now and then load when first opened, so the app starts with less to read.
const ShortcutsDialog = lazy(() => import("./components/ShortcutsDialog"));
const QuickSwitcher = lazy(() => import("./components/QuickSwitcher"));
const DropboxCodeDialog = lazy(() => import("./components/DropboxCodeDialog"));
const HistoryDialog = lazy(() => import("./components/HistoryDialog"));
const ReviewLinks = lazy(() => import("./components/ReviewLinks"));
const ReminderDialog = lazy(() => import("./components/ReminderDialog"));
const FindReferences = lazy(() => import("./components/FindReferences"));
import { linkedNoteIds, setCurrentNoteForLinks, setNoteLinkSource } from "./editor/NoteLink";
import { setRaindropNotesSource, useRaindropConnected } from "./lib/raindrop";
import { ACCENTS, getPrefs, setPrefs, usePrefs, type Accent } from "./lib/prefs";
import { attachmentHit, isEmptySearch, matchesSearch, parseSearch } from "./lib/search";
import { fillContent, fillPlaceholders, TEMPLATES, templatesNotebook, templatesOf } from "./lib/templates";
import { findSavedPage, samePage, savedPageNote, UNREAD, unreadNotebook } from "./lib/unread";
import { canFetchPages } from "./lib/recognize";
import type { JSONContent } from "@tiptap/core";
import { fetchLinkThumb, findReviewNote, REVIEWED, reviewContent, reviewedAsLinks, reviewedNotebook, reviewNoteTags, withCardImage } from "./lib/reviewedNotes";
import { parseEmbed } from "./lib/embeds";
import { isSchemeTag } from "./lib/reviewTags";
import { deleteTag, removeStack, renameStack, renameTag, setNotebookStack, stacksOf } from "./lib/organize";

export interface SyncUi {
  dropbox: DropboxStatus;
  status: SyncStatus | null;
  connecting: boolean;
  /** iPhone Home Screen app: waiting for the code Dropbox shows. */
  awaitingCode: boolean;
  submitCode: (code: string) => void;
  error: string | null;
  connect: (appKey: string) => void;
  disconnect: () => void;
  syncNow: () => void;
}

function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

const TRASH_DAYS = 30;
const SB_DEFAULT = 240;
const LIST_DEFAULT = 340;

type Dialog =
  | { kind: "newNotebook" }
  | { kind: "renameNotebook"; id: string }
  | { kind: "deleteNotebook"; id: string }
  | { kind: "deleteNote"; id: string }
  | { kind: "emptyTrash" }
  | { kind: "stackNotebook"; id: string }
  | { kind: "renameStack"; stack: string }
  | { kind: "renameTag"; tag: string }
  | { kind: "deleteTag"; tag: string };

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [view, setView] = useState<View>({ kind: "all" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortMode>(() => (localStorage.getItem("notewell-sort") as SortMode) || "updated");
  const [focusMode, setFocusMode] = useState(false);
  /** Desktop: a second note shown next to the open one ("Open side by side"). */
  const [sideId, setSideId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showSwitcher, setShowSwitcher] = useState(false);
  // Screen sizes:
  //  - narrow (< 600 px): phone, or iPhone Duo folded — one screen at a time
  //  - medium (600–1099 px): iPhone Duo unfolded, iPad portrait, narrow window — list + note side by side,
  //    sidebar as a drawer
  //  - wide: the full three-column desktop layout
  // Layout from the width + device orientation (heights are unreliable on iOS right after launch/rotation).
  const layout = useLayoutMode();
  // iPhone app with the native SwiftUI frame: the frame shows sidebar, list and toolbars; the page only the note.
  const [nativeShell, setNativeShell] = useState(false);
  const narrow = layout === "phone" || nativeShell;
  const medium = layout === "tablet" && !nativeShell;
  const compact = narrow || medium;
  // iPhone Duo unfolded sideways / iPad: a slim icon rail instead of only the ☰ drawer.
  const railWide = useMediaQuery("(min-width: 820px)");
  const showRail = medium && railWide && !nativeShell;
  // Long-press / right-click menu on a note in the list.
  const [noteMenu, setNoteMenu] = useState<{ id: string; at: { x: number; y: number } | null } | null>(null);
  const [mobilePane, setMobilePaneState] = useState<"list" | "editor">("list");
  // iPhone app: a note is only opened on screen when something asked to show it (tap, new note, note link, quick
  // switcher, reminder, widget) — those all switch the phone layout to the note. Selection changes on their own
  // (switching views, unstarring in Shortcuts, a note leaving the list) never open a note.
  const nativeOpen = useRef(false);
  const setMobilePane = useCallback((pane: "list" | "editor") => {
    if (pane === "editor") nativeOpen.current = true;
    setMobilePaneState(pane);
  }, []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const dataRef = useRef<AppData | null>(null);
  dataRef.current = data;
  const searchRef = useRef<HTMLInputElement>(null);
  const [sbWidth, setSbWidth] = useStoredNumber("notewell-w-sidebar", SB_DEFAULT);
  const [listWidth, setListWidth] = useStoredNumber("notewell-w-list", LIST_DEFAULT);
  // Bumped when a note changes outside the editor (quick note window, another device, restored version),
  // so an open editor shows the new version.
  const [quickRev, setQuickRev] = useState<Record<string, number>>({});
  const bumpRev = (ids: string[]) =>
    setQuickRev((r) => Object.fromEntries([...Object.entries(r), ...ids.map((id) => [id, (r[id] ?? 0) + 1])]));
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  // Search filters (notebook / tag / date) and reminders.
  const [noteFilter, setNoteFilter] = useState<NoteFilter>({ notebookId: null, tag: null, since: "any" });
  const [reminderFor, setReminderFor] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const [findOpen, setFindOpen] = useState(false);

  /** Find references → "Create note": a new note with the picked saved links as cards. */
  /**
   * Reviewed links → notes in the "Reviewed" notebook (created when missing): one note per link, found again
   * by the link's id, so reviewing again updates the same note. A new description replaces the note's text;
   * none keeps it. Returns how many notes were created.
   */
  const saveReviewNotes = (items: { b: Bookmark; schemeTags: string[]; description: string; rating: number | null }[]) => {
    // Which links already have a note (from the data as it is now; the update below may run later).
    const cur = dataRef.current;
    const curNb = cur && reviewedNotebook(cur.notebooks);
    const existing = items.map(({ b }) => (cur && curNb ? findReviewNote(cur.notes, curNb.id, b.id) : undefined));
    const created = existing.filter((n) => !n).length;
    const changed = existing.filter((n): n is Note => !!n).map((n) => n.id);
    setData((d) => {
      if (!d || !items.length) return d;
      let notebooks = d.notebooks;
      let nb = reviewedNotebook(notebooks);
      if (!nb) {
        nb = { id: uid(), name: REVIEWED, createdAt: Date.now() };
        notebooks = [...notebooks, nb];
      }
      const notes = [...d.notes];
      const fresh: Note[] = [];
      const now = Date.now();
      for (const { b, schemeTags, description, rating } of items) {
        const tags = reviewNoteTags(b, schemeTags, isSchemeTag);
        const i = notes.findIndex((n) => n === findReviewNote(notes, nb!.id, b.id));
        if (i >= 0) {
          const old = notes[i];
          const content = description.trim() ? reviewContent(b, description) : old.content;
          notes[i] = {
            ...old,
            tags: [...new Set([...old.tags.filter((t) => !isSchemeTag(t)), ...tags])],
            starred: rating != null ? rating === 5 : old.starred,
            content,
            text: docText(content),
            thumb: findThumb(content) ?? old.thumb,
            updatedAt: now,
          };
        } else {
          const content = reviewContent(b, description);
          fresh.push({
            id: uid(),
            title: b.title,
            content,
            text: docText(content),
            thumb: findThumb(content) ?? b.cover,
            notebookId: nb.id,
            tags,
            starred: rating === 5,
            trashedAt: null,
            createdAt: b.created ? Date.parse(b.created) || now : now,
            updatedAt: now,
          });
        }
      }
      return { ...d, notebooks, notebooksUpdatedAt: notebooks !== d.notebooks ? now : d.notebooksUpdatedAt, notes: [...fresh, ...notes] };
    });
    if (changed.length) bumpRev(changed);
    void fillReviewThumbs(items.map((x) => x.b).filter((b) => !b.cover && !parseEmbed(b.link)));
    return created;
  };

  /**
   * Links without a cover from Raindrop (often Vimeo and ordinary web pages): fetch a picture in the
   * background and put it on the note's card and in the note list. Four at a time; failures are skipped.
   */
  const fillReviewThumbs = async (links: Bookmark[]) => {
    const queue = [...links];
    await new Promise((r) => setTimeout(r, 300)); // let the new notes land in the data first
    const worker = async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        const image = await fetchLinkThumb(b.link);
        if (!image) continue;
        const d = dataRef.current;
        const nb = d && reviewedNotebook(d.notebooks);
        const note = d && nb ? findReviewNote(d.notes, nb.id, b.id) : undefined;
        if (!note) continue;
        const content = withCardImage(note.content, image);
        if (content === note.content || findThumb(content) !== image) continue;
        updateNote(note.id, { content, thumb: note.thumb && !note.thumb.startsWith("http") ? note.thumb : image });
        bumpRev([note.id]);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  };

  const createReferencesNote = async (title: string, links: Bookmark[]) => {
    const names = await collectionNames().catch(() => new Map<number, string>());
    const now = Date.now();
    const content = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: `${links.length} reference${links.length === 1 ? "" : "s"} from your saved links.` }] },
        ...links.map((b) => ({
          type: "linkPreview",
          attrs: {
            url: b.link,
            title: b.title,
            description: b.excerpt || null,
            image: b.cover,
            siteName: b.domain,
            favicon: null,
            status: "ready",
            raindropId: b.id > 0 ? b.id : null,
            collection: b.collectionId === -1 ? REVIEWED : (names.get(b.collectionId) ?? null), // Find references: links from Reviewed notes
          },
        })),
        { type: "paragraph" },
      ],
    };
    const note: Note = {
      id: uid(),
      title,
      content,
      text: docText(content),
      thumb: findThumb(content),
      notebookId: data?.defaultNotebookId ?? "",
      tags: [],
      starred: false,
      trashedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    setData((d) => d && { ...d, notes: [note, ...d.notes] });
    setView({ kind: "all" });
    setSearch("");
    setSelectedId(note.id);
    setMobilePane("editor");
    setFindOpen(false);
    links.forEach((b) => b.id > 0 && void markInNotewell(b.id));
    setToast({ text: `Note created with ${links.length} reference${links.length === 1 ? "" : "s"}` });
  };

  /** Saves right away, including the last keystrokes the editor hasn't handed over yet. */
  const saveNow = async () => {
    window.dispatchEvent(new Event("notewell:flush-editor"));
    await new Promise((r) => setTimeout(r, 40)); // let React apply them
    if (dataRef.current) await saveData(dataRef.current);
  };

  // ---- Load & persist ----
  useEffect(() => {
    loadData()
      .then((d) => {
        const data = d ?? seedData();
        // Fill in list previews for notes that have never been opened on this device.
        const notes = data.notes.map((n) => (!n.text && n.content ? { ...n, text: docText(n.content) } : n));
        const cleaned = dedupeStarterNotebooks({ ...data, notes });
        // If duplicate notebooks were merged, upload the cleaned-up list so every device gets it.
        // Once: an "Unread" notebook made before 2026-12-21 was never marked for upload.
        const unsent = !localStorage.getItem("notewell-unread-sent") && !!unreadNotebook(cleaned.notebooks);
        localStorage.setItem("notewell-unread-sent", "1");
        setData(unsent || cleaned.notebooks.length !== data.notebooks.length ? { ...cleaned, notebooksUpdatedAt: Date.now() } : cleaned);
        if (loadNotice) setToast({ text: loadNotice });
      })
      .catch((e) => setLoadError(String(e)));
    const unlisten = onAppClose(() => dataRef.current);
    // Closing the window hides it to the tray: save straight away rather than waiting for the autosave.
    const onHide = () => {
      if (document.visibilityState === "hidden") saveNow().catch(() => {});
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      unlisten.then((fn) => fn());
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  // ---- Notes coming from the quick-note window (Ctrl+Alt+N) ----
  useEffect(() => {
    if (!isTauri || !data) return;
    const offs = [
      listen<Note>("quick-note", ({ payload: note }) => {
        const empty = !note.title.trim() && !note.text.trim() && !note.thumb;
        setData((d) => {
          if (!d) return d;
          const exists = d.notes.some((n) => n.id === note.id);
          if (empty) return exists ? removeNotes(d, [note.id]) : d;
          const fixed = d.notebooks.some((nb) => nb.id === note.notebookId) ? note : { ...note, notebookId: d.defaultNotebookId };
          return { ...d, notes: exists ? d.notes.map((n) => (n.id === note.id ? fixed : n)) : [fixed, ...d.notes] };
        });
        bumpRev([note.id]);
      }),
      listen<string>("quick-note-open", async ({ payload: id }) => {
        setView({ kind: "all" });
        setSearch("");
        setSelectedId(id);
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const w = getCurrentWindow();
        await w.unminimize();
        await w.show();
        await w.setFocus();
      }),
    ];
    return () => offs.forEach((p) => p.then((off) => off()));
  }, [!!data]);

  useEffect(() => {
    if (!data) return;
    setSaveState("saving");
    const t = setTimeout(() => {
      saveData(data)
        .then(() => setSaveState("saved"))
        .catch(() => setSaveState("error"));
    }, 500);
    return () => clearTimeout(t);
  }, [data]);

  useEffect(() => localStorage.setItem("notewell-sort", sort), [sort]);

  // ---- Dropbox sync ----
  const [dbx, setDbx] = useState<DropboxStatus>({ connected: false, account: null, app_key: null });
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [connecting, setConnecting] = useState(false);
  // Web (Home Screen app): a Dropbox sign-in waiting for its code — also after iOS restarted the app.
  const [awaitingCode, setAwaitingCode] = useState(() => !isTauri && !!pendingCodeSignIn());
  const [syncError, setSyncError] = useState<string | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);

  useEffect(() => {
    // Web: if we just came back from Dropbox's sign-in page, finish connecting first.
    (isTauri ? Promise.resolve(null) : restoreWebAuth().then(() => completeWebSignIn()))
      .catch((e) => setSyncError(String(e)))
      .then(() => dropboxStatus())
      .then(setDbx)
      .catch(() => {});
  }, []);

  const loaded = !!data;
  useEffect(() => {
    if (!loaded || !dbx.connected) return;
    const engine = new SyncEngine(
      () => dataRef.current,
      (fn) => setData((d) => (d ? fn(d) : d)),
      setSyncStatus,
      // Show the new version in an open editor when its note was changed on another device.
      bumpRev,
    );
    engineRef.current = engine;
    engine.start();
    return () => {
      engine.stop();
      engineRef.current = null;
    };
  }, [loaded, dbx.connected]);

  useEffect(() => {
    engineRef.current?.schedulePush();
  }, [data]);

  const syncUi: SyncUi = {
    dropbox: dbx,
    status: syncStatus,
    connecting,
    awaitingCode,
    error: syncError,
    connect: (appKey) => {
      setConnecting(true);
      setSyncError(null);
      connectDropbox(appKey.trim())
        .then(async (result) => {
          if (result === NEEDS_CODE) setAwaitingCode(true);
          else setDbx(await dropboxStatus());
        })
        .catch((e) => setSyncError(String(e)))
        .finally(() => setConnecting(false));
    },
    submitCode: (code) => {
      setConnecting(true);
      setSyncError(null);
      finishWebSignInWithCode(code)
        .then(async () => {
          setAwaitingCode(false);
          setDbx(await dropboxStatus());
        })
        .catch((e) => setSyncError(String(e)))
        .finally(() => setConnecting(false));
    },
    disconnect: () => {
      disconnectDropbox()
        .catch(() => {})
        .then(() => {
          // Forget sync bookkeeping; reconnecting starts a fresh, safe merge.
          setData((d) => (d ? { ...d, sync: undefined } : d));
          setSyncStatus(null);
          setDbx({ connected: false, account: null, app_key: dbx.app_key });
        });
    },
    syncNow: () => engineRef.current?.syncNow(),
  };

  // ---- Derived ----
  const allTags = useMemo(() => {
    const s = new Set<string>();
    data?.notes.forEach((n) => !n.trashedAt && n.tags.forEach((t) => s.add(t)));
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [data]);

  const visibleNotes = useMemo(() => {
    if (!data) return [];
    const q = parseSearch(search);
    let list = data.notes.filter((n) => {
      if (view.kind === "trash") return n.trashedAt !== null;
      if (n.trashedAt !== null) return false;
      if (view.kind === "shortcuts") return n.starred;
      if (view.kind === "notebook") return n.notebookId === view.id;
      if (view.kind === "tag") return n.tags.includes(view.tag);
      if (view.kind === "reminders") return n.remindAt != null;
      return true;
    });
    // Search filters.
    if (noteFilter.notebookId) list = list.filter((n) => n.notebookId === noteFilter.notebookId);
    if (noteFilter.tag) list = list.filter((n) => n.tags.includes(noteFilter.tag!));
    if (noteFilter.since !== "any") {
      const d = new Date();
      const start =
        noteFilter.since === "today"
          ? new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
          : noteFilter.since === "year"
            ? new Date(d.getFullYear(), 0, 1).getTime()
            : Date.now() - (noteFilter.since === "7d" ? 7 : 30) * 86400000;
      list = list.filter((n) => n.updatedAt >= start);
    }
    if (!isEmptySearch(q)) list = list.filter((n) => matchesSearch(n, q, data.notebooks));
    const sorted = [...list];
    if (sort === "title") sorted.sort((a, b) => (a.title || "Untitled").localeCompare(b.title || "Untitled"));
    else if (sort === "created") sorted.sort((a, b) => b.createdAt - a.createdAt);
    else sorted.sort((a, b) => b.updatedAt - a.updatedAt);
    // Pinned notes first (stable sort keeps the chosen order within each group).
    if (view.kind !== "trash") sorted.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    // Reminders: soonest first.
    if (view.kind === "reminders") sorted.sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0));
    return sorted;
  }, [data, view, search, sort, noteFilter]);

  // ---- Reminders ----
  const reminders = useMemo(() => (data?.notes ?? []).filter((n) => n.remindAt != null && n.trashedAt === null), [data]);
  const dueCount = reminders.filter((n) => (n.remindAt ?? 0) <= now).length;
  /** Set or clear a note's reminder (the date moves by 1 ms so it syncs without reordering). */
  const setReminder = (id: string, at: number | null) =>
    setData((d) => d && { ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, remindAt: at, updatedAt: n.updatedAt + 1 } : n)) });
  // A notice when a reminder comes due while Notewell is open (once per reminder per session).
  const notified = useRef(new Set<string>());
  useEffect(() => {
    const due = reminders.find((n) => (n.remindAt ?? 0) <= now && !notified.current.has(`${n.id}@${n.remindAt}`));
    if (!due) return;
    notified.current.add(`${due.id}@${due.remindAt}`);
    setToast({
      text: `Reminder: “${(due.title.trim() || "Untitled").slice(0, 50)}”`,
      actionLabel: "Open",
      undo: () => {
        setSearch("");
        setView({ kind: "reminders" });
        setSelectedId(due.id);
        setMobilePane("editor");
      },
    });
  }, [reminders, now]);

  // System notifications, also when Notewell is hidden or closed (iPhone) / in the tray (Windows, Mac).
  const upcoming = JSON.stringify(
    reminders
      // Ones that just came due stay in the list a while, so the desktop app's clock can't miss them.
      .filter((n) => n.remindAt! > now - 10 * 60_000)
      .sort((a, b) => a.remindAt! - b.remindAt!)
      .slice(0, 60) // iOS keeps at most 64
      .map((n) => ({ id: n.id, title: (n.title.trim() || n.text.trim().split("\n")[0] || "Untitled").slice(0, 120), at: n.remindAt! })),
  );
  useEffect(() => {
    if (!loaded) return;
    const list = JSON.parse(upcoming) as UpcomingReminder[];
    if (nativeShell) pushNative({ reminders: list });
    else if (isTauri) void import("@tauri-apps/api/core").then(({ invoke }) => invoke("set_reminders", { list })).catch((e) => console.warn("Reminders:", e));
  }, [upcoming, loaded, nativeShell]);

  // Keep a valid selection when the list changes.
  useEffect(() => {
    if (!data) return;
    // iPhone app, note on screen: keep showing it even if it just left this list (unstarred in Shortcuts, …).
    if (nativeShell && nativeColumn.current === "detail" && selectedId && data.notes.some((n) => n.id === selectedId)) return;
    if (!selectedId || !visibleNotes.some((n) => n.id === selectedId)) {
      setSelectedId(visibleNotes[0]?.id ?? null);
    }
  }, [visibleNotes]);

  const selected = data?.notes.find((n) => n.id === selectedId) ?? null;
  const sideNote =
    sideId && sideId !== selectedId && layout === "wide"
      ? (data?.notes.find((n) => n.id === sideId && n.trashedAt === null) ?? null)
      : null;

  // ---- Links between notes ("[[") ----
  useEffect(() => {
    setNoteLinkSource(() => (dataRef.current?.notes ?? []).map((n) => ({ id: n.id, title: n.title, trashed: n.trashedAt !== null })));
    setRaindropNotesSource(() =>
      (dataRef.current?.notes ?? []).map((n) => ({ id: n.id, title: n.title, trashed: n.trashedAt !== null, content: n.content })),
    );
  }, []);
  useEffect(() => setCurrentNoteForLinks(selectedId), [selectedId]);
  const openNote = useCallback((id: string) => {
    const target = dataRef.current?.notes.find((n) => n.id === id);
    if (!target) return;
    window.dispatchEvent(new Event("notewell:flush-editor"));
    setSearch("");
    setView(target.trashedAt !== null ? { kind: "trash" } : { kind: "all" });
    setSelectedId(id);
    setMobilePane("editor");
  }, []);
  useEffect(() => {
    const onOpen = (e: Event) => openNote((e as CustomEvent<string>).detail);
    // Shift+click on a note link: open it side by side (wide window), else as usual.
    const onOpenSide = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (layout === "wide" && id !== selectedId) setSideId(id);
      else openNote(id);
    };
    window.addEventListener("notewell:open-note", onOpen);
    window.addEventListener("notewell:open-note-side", onOpenSide);
    return () => {
      window.removeEventListener("notewell:open-note", onOpen);
      window.removeEventListener("notewell:open-note-side", onOpenSide);
    };
  }, [openNote, layout, selectedId]);
  // A date chip's "Remind me that day" → the open note's reminder at 9:00 that day.
  useEffect(() => {
    const onRemind = (e: Event) => {
      const d = fromIso((e as CustomEvent<string>).detail);
      if (!d || !selectedId) return;
      d.setHours(9, 0, 0, 0);
      setReminder(selectedId, d.getTime());
      setToast({ text: `Reminder set for ${d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` });
    };
    window.addEventListener("notewell:remind-on", onRemind);
    return () => window.removeEventListener("notewell:remind-on", onRemind);
  });
  /** Notes that link to the open note (shown as "Linked from" under it). */
  const backlinks = useMemo(
    () =>
      selected && data
        ? data.notes
            .filter((n) => n.id !== selected.id && n.trashedAt === null && linkedNoteIds(n.content).includes(selected.id))
            .map((n) => ({ id: n.id, title: n.title.trim() || "Untitled" }))
        : [],
    [data?.notes, selected?.id],
  );

  // ---- Actions ----
  const updateNote = useCallback((id: string, patch: Partial<Note>) => {
    setData((d) =>
      d && {
        ...d,
        notes: d.notes.map((n) => (n.id === id ? { ...n, updatedAt: Date.now(), ...patch } : n)),
      },
    );
  }, []);

  const createNote = useCallback(() => {
    if (!data) return;
    const now = Date.now();
    const notebookId = view.kind === "notebook" ? view.id : data.defaultNotebookId;
    const note: Note = {
      id: uid(),
      title: "",
      content: null,
      text: "",
      thumb: null,
      notebookId,
      tags: view.kind === "tag" ? [view.tag] : [],
      starred: view.kind === "shortcuts",
      trashedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    setData((d) => d && { ...d, notes: [note, ...d.notes] });
    if (view.kind === "trash") setView({ kind: "all" });
    setSearch("");
    setSelectedId(note.id);
    setMobilePane("editor");
  }, [data, view]);

  /** "Save to Notewell" (share sheet / bookmark button): the page as a note in "Unread" (created when missing).
   *  A page saved before is opened instead of saved twice. */
  const saveToUnread = (url: string, title: string | null) => {
    if (!data || !/^https?:\/\//i.test(url)) return;
    const existing = findSavedPage(data.notes, url);
    const now = Date.now();
    let nb = unreadNotebook(data.notebooks);
    const newNb = nb ? null : { id: uid(), name: UNREAD, createdAt: now };
    nb = nb ?? newNb!;
    const note = existing ?? savedPageNote(url, title, nb.id, now);
    if (!existing) {
      setData((d) => d && { ...d, notebooks: newNb ? [...d.notebooks, newNb] : d.notebooks, notebooksUpdatedAt: newNb ? now : d.notebooksUpdatedAt, notes: [note, ...d.notes] });
    }
    setView({ kind: "notebook", id: existing ? existing.notebookId : nb.id });
    setSearch("");
    setSelectedId(note.id);
    setMobilePane("editor");
    setToast({ text: existing ? "Already saved — opened it" : `Saved to ${UNREAD}` });
    if (!existing && canFetchPages && !parseEmbed(url)) void addReadableCopy(note.id, url);
  };

  /** Puts a readable copy of the page (closed toggle) under the card of a saved page. Quiet: no reordering. */
  const addReadableCopy = async (noteId: string, url: string) => {
    const copy = await import("./lib/readable").then((m) => m.readableCopy(url)).catch((e) => {
      console.warn("No readable copy", e);
      return null;
    });
    if (!copy) return;
    window.dispatchEvent(new Event("notewell:flush-editor"));
    setData((d) => {
      const n = d?.notes.find((x) => x.id === noteId);
      if (!d || !n || n.trashedAt) return d;
      const blocks = [...((n.content as JSONContent | null)?.content ?? [])];
      if (blocks.some((b) => b.type === "details")) return d;
      const card = blocks.findIndex((b) => b.type === "linkPreview" && samePage(String(b.attrs?.url ?? ""), url));
      blocks.splice(card + 1, 0, copy.block);
      const content = { type: "doc", content: blocks };
      return { ...d, notes: d.notes.map((x) => (x.id === noteId ? { ...x, content, text: `${x.text}\n${copy.text}`.trim(), updatedAt: x.updatedAt + 1 } : x)) };
    });
    bumpRev([noteId]);
  };

  /** A copy of a note in the "Templates" notebook (created when missing). */
  const saveAsTemplate = (id: string) => {
    const src = data?.notes.find((n) => n.id === id);
    if (!data || !src) return;
    const now = Date.now();
    let nb = templatesNotebook(data.notebooks);
    const newNb = nb ? null : { id: uid(), name: TEMPLATES, createdAt: now };
    nb = nb ?? newNb!;
    const copy: Note = { ...src, id: uid(), notebookId: nb.id, starred: false, pinned: false, remindAt: null, createdAt: now, updatedAt: now };
    setData((d) => d && { ...d, notebooks: newNb ? [...d.notebooks, newNb] : d.notebooks, notebooksUpdatedAt: newNb ? now : d.notebooksUpdatedAt, notes: [copy, ...d.notes] });
    setToast({ text: `“${src.title.trim() || "Untitled"}” saved as a template — find it under New ▾ › From template` });
  };

  /** A new note from a template, in the current notebook (or the default one), with {{date}} etc. filled in. */
  const createFromTemplate = (templateId: string) => {
    const t = data?.notes.find((n) => n.id === templateId);
    if (!data || !t) return;
    const now = Date.now();
    const tplNb = templatesNotebook(data.notebooks);
    const notebookId = view.kind === "notebook" && view.id !== tplNb?.id ? view.id : data.defaultNotebookId;
    const content = fillContent(t.content);
    const note: Note = {
      id: uid(),
      title: fillPlaceholders(t.title),
      content,
      text: docText(content),
      thumb: findThumb(content),
      notebookId,
      tags: [...t.tags],
      starred: false,
      trashedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    setData((d) => d && { ...d, notes: [note, ...d.notes] });
    if (view.kind === "trash" || (view.kind === "notebook" && view.id === tplNb?.id)) setView({ kind: "all" });
    setSearch("");
    setSelectedId(note.id);
    setMobilePane("editor");
  };

  const duplicateNote = (id: string) => {
    if (!data) return;
    const src = data.notes.find((n) => n.id === id);
    if (!src) return;
    const now = Date.now();
    const copy: Note = { ...src, id: uid(), title: `${src.title || "Untitled"} (copy)`, starred: false, pinned: false, remindAt: null, createdAt: now, updatedAt: now };
    setData((d) => d && { ...d, notes: [copy, ...d.notes] });
    setSelectedId(copy.id);
  };

  /** Star / pin: the date moves by just 1 ms (so the list order stays put), which is enough for sync to
   *  see the change and upload it. */
  const toggleFlag = (id: string, flag: "starred" | "pinned") =>
    setData((d) => d && { ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, [flag]: !n[flag], updatedAt: n.updatedAt + 1 } : n)) });

  const trashNote = (id: string) => updateNote(id, { trashedAt: Date.now() });

  // Notes in Trash for more than 30 days are deleted for good (checked at start and every few hours).
  useEffect(() => {
    if (!loaded) return;
    const purge = () =>
      setData((d) => {
        if (!d) return d;
        const old = d.notes.filter((n) => n.trashedAt !== null && Date.now() - n.trashedAt > TRASH_DAYS * 86400000).map((n) => n.id);
        return old.length ? removeNotes(d, old) : d;
      });
    purge();
    const t = setInterval(purge, 4 * 60 * 60 * 1000);
    return () => clearInterval(t);
  }, [loaded]);

  // ---- Backup & export ----
  const backupUi: BackupUi = {
    exportBackup: async () => {
      try {
        await saveNow();
        const { name, content, missing } = await makeBackup(dataRef.current!);
        const path = await saveFile(name, content, "application/json");
        const without = missing ? ` Not included: ${missing} picture${missing === 1 ? "" : "s"} or file${missing === 1 ? "" : "s"} that couldn't be downloaded.` : "";
        if (path || without) setToast({ text: `Backup saved${path ? ` to ${path}` : ""}.${without}` });
      } catch (e) {
        setToast({ text: `Backup failed: ${String(e).slice(0, 120)}` });
      }
    },
    exportMarkdown: async () => {
      try {
        await saveNow();
        const { name, content } = makeMarkdown(dataRef.current!);
        const path = await saveFile(name, content, "text/markdown");
        if (path) setToast({ text: `Exported to ${path}` });
      } catch (e) {
        setToast({ text: `Export failed: ${String(e).slice(0, 120)}` });
      }
    },
    showDailyBackups: isTauri
      ? async () => {
          try {
            const { invoke } = await import("@tauri-apps/api/core");
            const dir = await invoke<string>("backups_folder");
            const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
            await revealItemInDir(dir);
          } catch (e) {
            setToast({ text: `Couldn't open the backups folder: ${String(e).slice(0, 100)}` });
          }
        }
      : undefined,
    restore: async (file) => {
      try {
        await saveNow();
        const r = await restoreBackup(dataRef.current!, await file.text());
        setData(r.data);
        bumpRev(r.data.notes.map((n) => n.id));
        setToast({ text: `Restored: ${r.added} notes added, ${r.updated} updated` });
      } catch (e) {
        setToast({ text: String(e instanceof Error ? e.message : e).slice(0, 140) });
      }
    },
  };
  const restoreNote = (id: string) => {
    if (!data) return;
    const note = data.notes.find((n) => n.id === id);
    // If its notebook was deleted, restore into the default notebook.
    const nbExists = data.notebooks.some((nb) => nb.id === note?.notebookId);
    updateNote(id, { trashedAt: null, ...(nbExists ? {} : { notebookId: data.defaultNotebookId }) });
  };

  const createNotebook = (name: string) => {
    if (!data) return;
    const nb = { id: uid(), name, createdAt: Date.now() };
    setData((d) => d && { ...d, notebooks: [...d.notebooks, nb], notebooksUpdatedAt: Date.now() });
    setView({ kind: "notebook", id: nb.id });
  };

  const renameNotebook = (id: string, name: string) =>
    setData((d) => d && { ...d, notebooks: d.notebooks.map((nb) => (nb.id === id ? { ...nb, name } : nb)), notebooksUpdatedAt: Date.now() });

  const deleteNotebook = (id: string) => {
    if (!data || data.notebooks.length <= 1) return;
    const now = Date.now();
    setData((d) => {
      if (!d || d.notebooks.length <= 1) return d;
      const remaining = d.notebooks.filter((nb) => nb.id !== id);
      return {
        ...d,
        notebooks: remaining,
        deletedNotebooks: [...(d.deletedNotebooks ?? []), id],
        notebooksUpdatedAt: now,
        defaultNotebookId: d.defaultNotebookId === id ? remaining[0].id : d.defaultNotebookId,
        notes: d.notes.map((n) => (n.notebookId === id && !n.trashedAt ? { ...n, trashedAt: now, updatedAt: now } : n)),
      };
    });
    if (view.kind === "notebook" && view.id === id) setView({ kind: "all" });
  };

  // ---- Keyboard shortcuts ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const dialogOpen = !!document.querySelector(".modal");
      if (dialogOpen && e.key !== "Escape") return;
      if (mod && !e.shiftKey && !e.altKey && key === "n") {
        e.preventDefault();
        createNote();
      } else if (mod && e.shiftKey && key === "n") {
        e.preventDefault();
        setDialog({ kind: "newNotebook" });
      } else if (mod && !e.altKey && key === "f") {
        e.preventDefault();
        setFocusMode(false);
        setTimeout(() => searchRef.current?.focus(), 0);
      } else if (mod && e.shiftKey && key === "u") {
        e.preventDefault();
        setPrefs({ showOutline: !getPrefs().showOutline });
      } else if (mod && !e.shiftKey && !e.altKey && key === "o") {
        e.preventDefault();
        setShowSwitcher((v) => !v);
      } else if (mod && e.shiftKey && key === "t") {
        e.preventDefault();
        window.dispatchEvent(new Event("notewell:focus-tags"));
      } else if (mod && (key === "/" || key === "?" || e.code === "Slash" || e.code === "NumpadDivide")) {
        e.preventDefault();
        setShowShortcuts((s) => !s);
      } else if (e.key === "F11") {
        e.preventDefault();
        setFocusMode((f) => !f);
      } else if (e.key === "Escape" && focusMode && !document.querySelector(".modal, .dropdown-panel")) {
        setFocusMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [createNote, focusMode]);

  // ---- Note list keyboard: arrows, Enter, Delete/Backspace ----
  const listRef = useRef<HTMLDivElement>(null);
  /** A short message at the bottom; `undo` is its button (labelled "Undo", or `actionLabel`). */
  const [toast, setToast] = useState<{ text: string; undo?: () => void; actionLabel?: string } | null>(null);
  useEffect(() => {
    const onToast = (e: Event) => setToast({ text: String((e as CustomEvent).detail) });
    window.addEventListener("notewell:toast", onToast);
    return () => window.removeEventListener("notewell:toast", onToast);
  }, []);

  // ---- Web version: a newer version was published and downloaded ----
  const [webUpdate, setWebUpdate] = useState(false);
  useEffect(() => (isTauri ? undefined : watchWebUpdates(() => setWebUpdate(true))), []);

  // ---- Automatic updates (desktop) ----
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [installing, setInstalling] = useState(false);
  useEffect(() => {
    if (!isTauri) return;
    const run = () => checkForUpdate().then((u) => u && setUpdate(u));
    const first = setTimeout(run, 8000);
    const every = setInterval(run, 6 * 60 * 60 * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);
  const installUpdate = async () => {
    if (!update) return;
    setInstalling(true);
    try {
      await saveNow(); // never lose a note to an update
      await update.install();
    } catch (e) {
      setInstalling(false);
      setToast({ text: `Update failed: ${String(e).slice(0, 120)}` });
    }
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // "Escape" in the editor hands focus back to the list (EditorPane dispatches this).
  useEffect(() => {
    const focusList = () => listRef.current?.focus();
    const shortcuts = () => setShowShortcuts(true);
    window.addEventListener("notewell:focus-list", focusList);
    window.addEventListener("notewell:shortcuts", shortcuts);
    return () => {
      window.removeEventListener("notewell:focus-list", focusList);
      window.removeEventListener("notewell:shortcuts", shortcuts);
    };
  }, []);

  // Keep the selected card visible when moving with the keyboard.
  useEffect(() => {
    if (selectedId) document.getElementById(`note-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const i = visibleNotes.findIndex((n) => n.id === selectedId);
    const go = (j: number) => {
      const n = visibleNotes[Math.max(0, Math.min(visibleNotes.length - 1, j))];
      if (n) setSelectedId(n.id);
    };
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        go(i + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        go(i - 1);
        break;
      case "Home":
        e.preventDefault();
        go(0);
        break;
      case "End":
        e.preventDefault();
        go(visibleNotes.length - 1);
        break;
      case "Enter":
        e.preventDefault();
        window.dispatchEvent(new Event("notewell:focus-editor"));
        break;
      case "Delete":
      case "Backspace": {
        e.preventDefault();
        if (!selectedId || i < 0) break;
        if (view.kind === "trash") {
          setDialog({ kind: "deleteNote", id: selectedId });
          break;
        }
        const id = selectedId;
        const next = visibleNotes[i + 1] ?? visibleNotes[i - 1];
        const title = visibleNotes[i].title.trim() || "Untitled";
        trashNote(id);
        setSelectedId(next?.id ?? null);
        setToast({
          text: `“${title.length > 40 ? title.slice(0, 40) + "…" : title}” moved to Trash`,
          undo: () => {
            restoreNote(id);
            setSelectedId(id);
            listRef.current?.focus();
          },
        });
        break;
      }
    }
  };

  // ---- iPhone app: native frame (src/lib/nativeShell.ts, src-tauri/native-ios) ----
  const nativeAction = useRef<(a: NativeAction) => void>(() => {});
  useEffect(() => {
    if (!isNativeIOS) return;
    let live = true;
    startNative((a) => nativeAction.current(a)).then((ok) => {
      if (!live || !ok) return;
      document.documentElement.classList.add("native-shell");
      window.dispatchEvent(new Event("resize")); // the page now just fills the native frame's note area
      applyDynamicType();
      // A widget / share / quick action that opened the app: handled once the notes are there (and it decides what's
      // shown, instead of reopening the last note).
      waitingLinks.current.push(...startLinks);
      setNativeShell(true);
      setMobilePane("editor");
      nativeOpen.current = false; // the layout switch only — not a request to open a note
    });
    return () => {
      live = false;
    };
  }, []);
  // iPhone app: reopen where you left off (the list you were in, and the note if it was open).
  const restoredNative = useRef(false);
  const nativeColumn = useRef<"list" | "detail">("list");
  useEffect(() => {
    if (!nativeShell || !data || restoredNative.current) return;
    restoredNative.current = true;
    // Opened by a widget / share / quick action: that decides what's shown, not where you left off.
    if (lastLink.current.at || waitingLinks.current.length) return;
    try {
      const last = JSON.parse(localStorage.getItem("notewell-native-last") || "null") as {
        view?: View;
        id?: string | null;
        column?: "list" | "detail";
      } | null;
      if (!last) return;
      const v = last.view;
      const viewOk =
        v &&
        (v.kind !== "notebook" || data.notebooks.some((nb) => nb.id === v.id)) &&
        (v.kind !== "tag" || allTags.includes(v.tag));
      if (v && viewOk) setView(v);
      const note = last.id ? data.notes.find((n) => n.id === last.id) : undefined;
      if (note) {
        // Only jump into the note if it was open; otherwise just keep it selected in the list.
        nativeOpen.current = last.column === "detail";
        setSelectedId(note.id);
      }
    } catch {}
  }, [nativeShell, data]);
  useEffect(() => {
    if (!nativeShell || !restoredNative.current) return;
    try {
      localStorage.setItem("notewell-native-last", JSON.stringify({ view, id: selectedId, column: nativeColumn.current }));
    } catch {}
  });
  // iPhone app: opened from a widget or a quick action (long press on the icon): notewell://new · checklist · search.
  // Links wait in Rust until the page takes them (also the one that launched the app).
  const openFromLink = useRef<(url: string) => void>(() => {});
  const lastLink = useRef({ url: "", at: 0 });
  const waitingLinks = useRef<string[]>([]);
  openFromLink.current = (url: string) => {
    // Notes not loaded yet (the link started the app): handle it once they are.
    if (!data) {
      waitingLinks.current.push(url);
      return;
    }
    // The same link can arrive twice (native frame + Rust): once is enough.
    if (url === lastLink.current.url && Date.now() - lastLink.current.at < 3000) return;
    lastLink.current = { url, at: Date.now() };
    // Opened from a widget while the app was starting: measure the note area again once the frame has settled
    // (the note was laid out a little too low).
    window.setTimeout(() => window.dispatchEvent(new Event("resize")), 450);
    const action = /^notewell:\/\/([a-z]+)/i.exec(url)?.[1]?.toLowerCase();
    if (action === "open") {
      // The "Notewell" tile: the note list, not whatever note was open last.
      pushNative({ showList: true, at: Date.now() });
    } else if (action === "note") {
      // A note tapped in the "Latest notes" widget.
      const id = new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("id");
      const note = id ? data.notes.find((n) => n.id === id && n.trashedAt === null) : undefined;
      if (note) {
        setSelectedId(note.id);
        setMobilePane("editor");
      }
    } else if (action === "save") {
      // notewell://save?url=<page>&title=<title> — iPhone share sheet, bookmark button on the computer.
      const q = new URLSearchParams(url.slice(url.indexOf("?") + 1));
      const page = q.get("url");
      if (page) saveToUnread(page, q.get("title"));
    } else if (action === "new" || action === "checklist") {
      createNote();
      if (action === "checklist") {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("notewell:native-cmd", { detail: { type: "checklist" } })), 450);
      }
    } else if (action === "search") {
      pushNative({ focusSearch: true, at: Date.now() });
    }
  };
  useEffect(() => {
    if (!data || !waitingLinks.current.length) return;
    const links = waitingLinks.current;
    waitingLinks.current = [];
    links.forEach((u) => openFromLink.current(u));
  }, [data]);
  const linksReady = useRef(false);
  useEffect(() => {
    // iPhone app and desktop app (Windows / Mac: the "Save to Notewell" bookmark button opens notewell://save).
    if (!(nativeShell || isTauri) || !data || linksReady.current) return;
    linksReady.current = true;
    const drain = async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      const urls = await invoke<string[]>("pending_urls").catch(() => [] as string[]);
      urls.forEach((u) => openFromLink.current(u));
    };
    void drain();
    void import("@tauri-apps/api/event").then(({ listen }) => listen("notewell-open-url", () => void drain()));
  }, [nativeShell, data]);
  const raindropOn = useRaindropConnected();
  // iPhone app: what the native frame shows, in three parts so each is only rebuilt / sent when it changes
  // (typing in a note changes the list rows, not the sidebar; rows wait until typing pauses).
  const [thumbTick, setThumbTick] = useState(0);
  useEffect(() => {
    if (!nativeShell) return;
    let t = 0;
    onNativeThumbs(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setThumbTick((n) => n + 1), 150);
    });
    return () => window.clearTimeout(t);
  }, [nativeShell]);
  const nativeRows = useMemo((): NativeRow[] => {
    if (!nativeShell || !data) return [];
    const words = search.trim() ? parseSearch(search).words : [];
    const foundSnippet = (n: Note) => {
      const hit = words.length ? attachmentHit(n, words) : null;
      return hit && `${hit.kind === "picture" ? "In a picture" : hit.kind === "recording" ? "In a recording" : `In ${hit.name || `a ${hit.kind}`}`}: ${hit.snippet}`;
    };
    const nbName = (id: string) => data.notebooks.find((n) => n.id === id)?.name ?? "";
    const dateOf = (n: Note) => (sort === "created" ? n.createdAt : n.updatedAt);
    return visibleNotes.slice(0, 600).map((n) => ({
      id: n.id,
      title: n.title.trim() || "Untitled",
      // Longer than the list's two lines: the long-press preview shows more of the note. While searching, words
      // found only in a picture / PDF / recording show that text instead.
      snippet: foundSnippet(n) ?? n.text.replace(/\s+/g, " ").trim().slice(0, 420),
      meta: [relativeDate(dateOf(n)), view.kind !== "notebook" ? nbName(n.notebookId) : ""].filter(Boolean).join(" · "),
      pinned: !!n.pinned && view.kind !== "trash",
      starred: !!n.starred,
      thumb: nativeThumb(n.thumb),
      group: groupLabel(n, dateOf(n), now, sort, view.kind === "trash"),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nativeShell, data, visibleNotes, sort, view, now, thumbTick, search]);
  const nativePlaces = useMemo((): NativePlace[] => {
    if (!nativeShell || !data) return [];
    const live = data.notes.filter((n) => n.trashedAt === null);
    const perNotebook = new Map<string, number>();
    const perTag = new Map<string, number>();
    for (const n of live) {
      perNotebook.set(n.notebookId, (perNotebook.get(n.notebookId) ?? 0) + 1);
      for (const t of n.tags) perTag.set(t, (perTag.get(t) ?? 0) + 1);
    }
    return [
      { id: "all", name: "All Notes", icon: "note.text", count: live.length, section: "" },
      { id: "starred", name: "Shortcuts", icon: "star", count: live.filter((n) => n.starred).length, section: "" },
      { id: "reminders", name: "Reminders", icon: "bell", count: reminders.length, section: "" },
      ...[...data.notebooks]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((nb) => ({ id: `nb:${nb.id}`, name: nb.name, icon: "book.closed", count: perNotebook.get(nb.id) ?? 0, section: "Notebooks" })),
      ...allTags.map((tag) => ({ id: `tag:${tag}`, name: tag, icon: "tag", count: perTag.get(tag) ?? 0, section: "Tags" })),
      ...(raindropOn
        ? [
            { id: "tool:review", name: "Review Links", icon: "rectangle.stack", count: 0, section: "Saved Links" },
            { id: "tool:references", name: "Find References", icon: "magnifyingglass", count: 0, section: "Saved Links" },
          ]
        : []),
      { id: "trash", name: "Trash", icon: "trash", count: data.notes.length - live.length, section: "More" },
    ];
  }, [nativeShell, data, allTags, reminders.length, raindropOn]);
  useEffect(() => {
    if (!nativeShell) return;
    const t = window.setTimeout(() => pushNative({ rows: nativeRows }), 400);
    return () => window.clearTimeout(t);
  }, [nativeShell, nativeRows]);
  useEffect(() => {
    if (nativeShell) pushNative({ places: nativePlaces });
  }, [nativeShell, nativePlaces]);
  // iPhone app: notices ("Moved to Trash · Undo") are shown by the native frame (the page may be hidden).
  useEffect(() => {
    if (!nativeShell) return;
    pushNative({
      toast: { text: toast?.text ?? "", action: toast?.undo ? (toast.actionLabel ?? "Undo") : "", key: Date.now() },
    });
  }, [nativeShell, toast]);
  // iPhone app: what the "Latest notes" widget shows — newest notes and a few counts (written to the App Group by the
  // native frame). Sent a moment after changes settle, not on every keystroke.
  const widgetAccent = usePrefs().accent;
  const widgetJson = useMemo(() => {
    if (!nativeShell || !data) return "";
    // The widgets use the accent colour chosen in Settings.
    const accent = ACCENTS.find((a) => a.value === widgetAccent) ?? ACCENTS[0];
    const live = data.notes.filter((n) => n.trashedAt === null);
    const templates = templatesNotebook(data.notebooks)?.id;
    const unreadNb = unreadNotebook(data.notebooks)?.id;
    const latest = live
      .filter((n) => n.notebookId !== templates)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 6)
      .map((n) => ({
        id: n.id,
        title: n.title.trim() || "Untitled",
        snippet: n.text.replace(/\s+/g, " ").trim().slice(0, 90),
        when: relativeDate(n.updatedAt),
        pinned: !!n.pinned,
      }));
    return JSON.stringify({
      notes: latest,
      total: live.length,
      reminders: live.filter((n) => n.remindAt).length,
      unread: unreadNb ? live.filter((n) => n.notebookId === unreadNb).length : 0,
      synced: "",
      accentLight: accent.light,
      accentDark: accent.dark,
    });
  }, [nativeShell, data, widgetAccent]);
  useEffect(() => {
    if (!widgetJson) return;
    const t = window.setTimeout(() => pushNative({ widgetJson }), 2000);
    return () => window.clearTimeout(t);
  }, [widgetJson]);
  const prefsNow = usePrefs();
  useEffect(() => {
    if (!nativeShell) return;
    pushNative({
      settings: {
        checkedToBottom: prefsNow.checkedToBottom,
        waCopy: prefsNow.waCopy,
        sync: syncLabel(syncUi),
        dropbox: !!dbx.connected,
        build: __BUILD__,
      },
    });
  });
  useEffect(() => {
    if (!nativeShell || !data) return;
    const nbName = (id: string) => data.notebooks.find((n) => n.id === id)?.name ?? "";
    const place =
      view.kind === "shortcuts" ? "starred" : view.kind === "notebook" ? `nb:${view.id}` : view.kind === "tag" ? `tag:${view.tag}` : view.kind;
    const sel = data.notes.find((n) => n.id === selectedId) ?? null;
    const open = !!selectedId && nativeOpen.current;
    nativeOpen.current = false;
    // A note opened from here (new note, quick switcher) must be in the list right away, not after the pause.
    if (open) pushNative({ rows: nativeRows });
    const title =
      view.kind === "all" ? "Notes" : view.kind === "shortcuts" ? "Shortcuts" : view.kind === "reminders" ? "Reminders" : view.kind === "trash" ? "Trash" : view.kind === "tag" ? view.tag : nbName(view.id);
    pushNative({
      place,
      listTitle: title,
      selected: selectedId ?? "",
      open,
      // Always both keys, so this update keeps one shape (pushNative skips repeats per shape).
      note: sel ? { id: sel.id, title: sel.title, starred: !!sel.starred, pinned: !!sel.pinned, trashed: sel.trashedAt !== null, tags: sel.tags } : undefined,
      clearNote: !sel,
      // Quiet when all is well ("synced just now" all the time was noise); shown while syncing / offline / failing.
      status: dbx.connected && !/^Synced/.test(syncLabel(syncUi)) ? syncLabel(syncUi) : "",
      theme: getPrefs().theme,
      accent: getPrefs().accent,
    });
  });
  nativeAction.current = (a: NativeAction) => {
    const id = a.id ?? "";
    switch (a.type) {
      case "select":
        if (id && id !== selectedId) {
          window.dispatchEvent(new Event("notewell:flush-editor"));
          setSelectedId(id);
        }
        break;
      case "place": {
        const v: View =
          id === "starred" ? { kind: "shortcuts" } : id === "reminders" ? { kind: "reminders" } : id === "trash" ? { kind: "trash" } : id.startsWith("nb:") ? { kind: "notebook", id: id.slice(3) } : id.startsWith("tag:") ? { kind: "tag", tag: id.slice(4) } : { kind: "all" };
        setView(v);
        setSearch("");
        break;
      }
      case "tool":
        if (id === "tool:review") setReviewOpen(true);
        else if (id === "tool:references") setFindOpen(true);
        break;
      case "search":
        // The native search field has the keyboard; the hidden page must not grab it back.
        (document.activeElement as HTMLElement | null)?.blur?.();
        setSearch(a.text ?? "");
        break;
      case "new":
        createNote();
        break;
      case "star":
        if (id) toggleFlag(id, "starred");
        break;
      case "pin":
        if (id) toggleFlag(id, "pinned");
        break;
      case "trash":
        if (id) {
          trashNote(id);
          setToast({ text: "Note moved to Trash", undo: () => restoreNote(id) });
        }
        break;
      case "restore":
        if (id) restoreNote(id);
        break;
      case "duplicate":
        if (id) duplicateNote(id);
        break;
      case "template":
        if (id) saveAsTemplate(id);
        break;
      case "reminder":
        if (id) setReminderFor(id);
        break;
      case "history":
        if (id && dbx.connected) setHistoryFor(id);
        break;
      case "sync":
        engineRef.current?.syncNow();
        break;
      case "settings":
        setDrawerOpen(true);
        break;
      case "column":
        nativeColumn.current = a.text === "detail" ? "detail" : "list";
        // Back to the list from a note you never typed in: it's removed, like in Notes (no empty notes piling up
        // from the New Note widget). The editor hands over its last changes first.
        if (a.text !== "detail" && selectedId) {
          const id = selectedId;
          window.dispatchEvent(new Event("notewell:flush-editor"));
          window.setTimeout(() => {
            const n = dataRef.current?.notes.find((x) => x.id === id);
            if (n && isBlankNote(n)) {
              setData((d) => (d ? removeNotes(d, [id]) : d));
              setSelectedId((cur) => (cur === id ? null : cur));
            }
          }, 300);
        }
        break;
      case "link":
        if (a.text) openFromLink.current(a.text);
        break;
      case "keyboard":
        setNativeKeyboard(a.text === "open");
        break;
      case "toastAction":
        toast?.undo?.();
        setToast(null);
        break;
      case "toastDismiss":
        setToast(null);
        break;
      case "pref":
        if (a.kind === "checkedToBottom" || a.kind === "waCopy") setPrefs({ [a.kind]: a.text === "true" });
        break;
      case "theme":
        if (a.text === "light" || a.text === "dark" || a.text === "system") setPrefs({ theme: a.text });
        break;
      case "accent":
        if (ACCENTS.some((x) => x.value === a.text)) setPrefs({ accent: a.text as Accent });
        break;
      default:
        // Editor commands (checklist, text style, attach, tags, share) go to the open note.
        window.dispatchEvent(new CustomEvent("notewell:native-cmd", { detail: a }));
    }
  };

  if (loadError) {
    return <div className="app-loading">Couldn't load your notes: {loadError}</div>;
  }
  if (!data) return <div className="app-loading">Loading…</div>;

  const nbName = (id: string) => data.notebooks.find((n) => n.id === id)?.name ?? "";
  const header =
    view.kind === "all"
      ? { title: "Notes", icon: "note" }
      : view.kind === "shortcuts"
        ? { title: "Shortcuts", icon: "star" }
        : view.kind === "reminders"
          ? { title: "Reminders", icon: "bell" }
        : view.kind === "trash"
          ? { title: "Trash", icon: "trash" }
          : view.kind === "tag"
            ? { title: view.tag, icon: "tag" }
            : { title: nbName(view.id), icon: "notebook" };

  // Phone: one screen at a time (list or note); the sidebar slides in as a drawer.
  const showSidebar = compact ? drawerOpen : !focusMode;
  const showList = !nativeShell && (narrow || !focusMode);
  const showEditor = !narrow || mobilePane === "editor";
  const layoutClass = (narrow ? " is-compact is-phone" : medium ? " is-compact is-tablet" : "") + (showRail ? " has-rail" : "");

  return (
    <div className={`app${focusMode && !narrow ? " is-focus" : ""}${layoutClass}`}>
      {/* iPhone: dark strip behind the status bar (clock, network icons) — see styles.css */}
      <div className="status-scrim" aria-hidden="true" />
      {compact && drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}
      {showRail && !focusMode && (
        <Rail
          view={view}
          onView={(v) => {
            setView(v);
            setSearch("");
          }}
          onMenu={() => setDrawerOpen(true)}
          onSearch={() => {
            setDrawerOpen(true);
            setTimeout(() => searchRef.current?.focus(), 250);
          }}
          onNewNote={createNote}
        />
      )}
      {showSidebar && (
        <Sidebar
          reminderCount={reminders.length}
          dueCount={dueCount}
          data={data}
          view={view}
          onView={(v) => {
            setView(v);
            setSearch("");
            setDrawerOpen(false);
            setMobilePane("list");
          }}
          search={search}
          onSearch={setSearch}
          onNewNote={createNote}
          templates={templatesOf(data.notes, data.notebooks)}
          onNewFromTemplate={createFromTemplate}
          onNewNotebook={() => setDialog({ kind: "newNotebook" })}
          onRenameNotebook={(id) => setDialog({ kind: "renameNotebook", id })}
          onDeleteNotebook={(id) => setDialog({ kind: "deleteNotebook", id })}
          onStackNotebook={(id) => setDialog({ kind: "stackNotebook", id })}
          onUnstackNotebook={(id) => setData((d) => d && setNotebookStack(d, id, null))}
          onRenameStack={(stack) => setDialog({ kind: "renameStack", stack })}
          onRemoveStack={(stack) => setData((d) => d && removeStack(d, stack))}
          onRenameTag={(tag) => setDialog({ kind: "renameTag", tag })}
          onFindReferences={() => {
            setDrawerOpen(false);
            setFindOpen(true);
          }}
          onReviewLinks={() => {
            setDrawerOpen(false);
            setReviewOpen(true);
          }}
          onDeleteTag={(tag) => setDialog({ kind: "deleteTag", tag })}
          allTags={allTags}
          searchRef={searchRef}
          width={compact ? undefined : sbWidth}
          onQuickNote={isTauri ? openQuickNote : undefined}
          sync={syncUi}
          backup={backupUi}
        />
      )}
      {!focusMode && !compact && (
        <Resizer label="Resize sidebar" width={sbWidth} min={180} max={420} defaultWidth={SB_DEFAULT} onChange={setSbWidth} />
      )}
      {showList && (
        <NoteList
          filter={noteFilter}
          onFilter={setNoteFilter}
          filterNotebooks={[...data.notebooks].sort((a, b) => a.name.localeCompare(b.name))}
          filterTags={allTags}
          now={now}
          inert={narrow && showEditor}
          width={compact ? undefined : listWidth}
          onMenu={compact && !showRail ? () => setDrawerOpen(true) : undefined}
          onNewNote={compact && !showRail ? createNote : undefined}
          onSearch={compact ? setSearch : undefined}
          touch={compact}
          onNoteMenu={(id, at) => setNoteMenu({ id, at })}
          sync={
            dbx.connected
              ? { label: syncLabel(syncUi), state: syncStatus?.state ?? "syncing", onSync: () => engineRef.current?.syncNow() }
              : undefined
          }
          listRef={listRef}
          onListKey={onListKey}
          title={search ? `Search results` : header.title}
          icon={search ? "search" : header.icon}
          notes={visibleNotes}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            // Remember it, so folding the phone keeps showing this note.
            setMobilePane("editor");
          }}
          sort={sort}
          onSort={setSort}
          isTrash={view.kind === "trash"}
          onEmptyTrash={() => setDialog({ kind: "emptyTrash" })}
          search={search}
          notebookName={nbName}
          showNotebook={view.kind !== "notebook" && data.notebooks.length > 1}
        />
      )}
      {!focusMode && !compact && (
        <Resizer label="Resize note list" width={listWidth} min={240} max={640} defaultWidth={LIST_DEFAULT} onChange={setListWidth} />
      )}
      {!showEditor ? null : selected ? (
        <ErrorBoundary scope="note" resetKey={selected.id}>
          <EditorPane
            key={selected.id}
            rev={quickRev[selected.id] ?? 0}
            backlinks={backlinks}
            onOpenNote={openNote}
            search={search}
            onToggleStar={() => toggleFlag(selected.id, "starred")}
            onTogglePin={() => toggleFlag(selected.id, "pinned")}
            onReminder={() => setReminderFor(selected.id)}
            onHistory={dbx.connected ? () => setHistoryFor(selected.id) : undefined}
            onBack={narrow && !nativeShell ? () => setMobilePane("list") : undefined}
            onNewNote={compact ? createNote : undefined}
            touchUi={compact}
            note={selected}
            notebooks={[...data.notebooks].sort((a, b) => a.name.localeCompare(b.name))}
            allTags={allTags}
            onChange={(patch) => updateNote(selected.id, patch)}
            onTrash={() => {
              const id = selected.id;
              trashNote(id);
              setMobilePane("list");
              setToast({ text: "Note moved to Trash", undo: () => { restoreNote(id); setSelectedId(id); } });
            }}
            onOpenTag={(tag) => {
              setFocusMode(false);
              setSearch("");
              setView({ kind: "tag", tag });
            }}
            onRestore={() => restoreNote(selected.id)}
            onDeleteForever={() => setDialog({ kind: "deleteNote", id: selected.id })}
            onDuplicate={() => duplicateNote(selected.id)}
            onSaveAsTemplate={() => saveAsTemplate(selected.id)}
            focusMode={focusMode}
            onToggleFocus={() => setFocusMode((f) => !f)}
            saveState={saveState}
          />
        </ErrorBoundary>
      ) : (
        <section className="editor-pane editor-empty">
          <Icon name="note" size={56} />
          <p>Select a note or create a new one</p>
          <button className="btn btn-primary" onClick={createNote}>
            <Icon name="plus" size={16} /> New note
          </button>
        </section>
      )}

      {sideNote && (
        <ErrorBoundary scope="note" resetKey={sideNote.id}>
          <EditorPane
            key={`side-${sideNote.id}`}
            onCloseSide={() => setSideId(null)}
            rev={quickRev[sideNote.id] ?? 0}
            backlinks={[]}
            onOpenNote={openNote}
            onToggleStar={() => toggleFlag(sideNote.id, "starred")}
            onTogglePin={() => toggleFlag(sideNote.id, "pinned")}
            onReminder={() => setReminderFor(sideNote.id)}
            onHistory={dbx.connected ? () => setHistoryFor(sideNote.id) : undefined}
            note={sideNote}
            notebooks={[...data.notebooks].sort((a, b) => a.name.localeCompare(b.name))}
            allTags={allTags}
            onChange={(patch) => updateNote(sideNote.id, patch)}
            onTrash={() => {
              const id = sideNote.id;
              trashNote(id);
              setSideId(null);
              setToast({ text: "Note moved to Trash", undo: () => restoreNote(id) });
            }}
            onOpenTag={(tag) => {
              setSearch("");
              setView({ kind: "tag", tag });
            }}
            onRestore={() => restoreNote(sideNote.id)}
            onDeleteForever={() => setDialog({ kind: "deleteNote", id: sideNote.id })}
            onDuplicate={() => duplicateNote(sideNote.id)}
            onSaveAsTemplate={() => saveAsTemplate(sideNote.id)}
            focusMode={focusMode}
            onToggleFocus={() => setFocusMode((f) => !f)}
            saveState={saveState}
          />
        </ErrorBoundary>
      )}
      {webUpdate && (
        <div className="update-banner" role="status">
          <Icon name="refresh" size={16} />
          <span>A new version of Notewell is ready</span>
          <button
            className="btn btn-primary btn-sm"
            onClick={async () => {
              await saveNow();
              location.reload();
            }}
          >
            Reload
          </button>
          <button className="update-later" onClick={() => setWebUpdate(false)}>Later</button>
        </div>
      )}
      {update && (
        <div className="update-banner" role="status">
          <Icon name="refresh" size={16} />
          <span>
            {installing ? `Installing Notewell ${update.version}…` : `Notewell ${update.version} is available`}
          </span>
          {!installing && (
            <>
              <button className="btn btn-primary btn-sm" onClick={installUpdate}>Restart to update</button>
              <button className="update-later" onClick={() => setUpdate(null)}>Later</button>
            </>
          )}
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              onClick={() => {
                toast.undo!();
                setToast(null);
              }}
            >
              {toast.actionLabel ?? "Undo"}
            </button>
          )}
          <button className="toast-close" title="Dismiss" onClick={() => setToast(null)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
      {noteMenu &&
        (() => {
          const n = data.notes.find((x) => x.id === noteMenu.id);
          if (!n) return null;
          return (
            <NoteActions
              note={n}
              notebooks={[...data.notebooks].sort((a, b) => a.name.localeCompare(b.name))}
              at={noteMenu.at}
              onClose={() => setNoteMenu(null)}
              onOpen={() => {
                setSelectedId(n.id);
                setMobilePane("editor");
              }}
              onStar={() => toggleFlag(n.id, "starred")}
              onPin={() => toggleFlag(n.id, "pinned")}
              onReminder={() => setReminderFor(n.id)}
              onMove={(notebookId) => updateNote(n.id, { notebookId })}
              onDuplicate={() => duplicateNote(n.id)}
              onSaveAsTemplate={() => saveAsTemplate(n.id)}
              onOpenSide={layout === "wide" && n.id !== selectedId ? () => setSideId(n.id) : undefined}
              onTrash={() => {
                trashNote(n.id);
                setToast({ text: "Note moved to Trash", undo: () => restoreNote(n.id) });
              }}
              onRestore={() => restoreNote(n.id)}
              onDeleteForever={() => setDialog({ kind: "deleteNote", id: n.id })}
            />
          );
        })()}
      <Suspense fallback={null}>
      {awaitingCode && pendingCodeSignIn() && (
        <DropboxCodeDialog
          url={pendingCodeSignIn()!.url}
          busy={connecting}
          error={syncError}
          onSubmit={(code) => syncUi.submitCode(code)}
          onCancel={() => {
            cancelCodeSignIn();
            setAwaitingCode(false);
            setSyncError(null);
          }}
        />
      )}
      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
      {showSwitcher && data && (
        <QuickSwitcher
          notes={data.notes}
          notebooks={data.notebooks}
          currentId={selectedId}
          onOpen={openNote}
          onClose={() => setShowSwitcher(false)}
        />
      )}
      {reminderFor && data.notes.find((n) => n.id === reminderFor) && (
        <ReminderDialog
          title={data.notes.find((n) => n.id === reminderFor)!.title}
          current={data.notes.find((n) => n.id === reminderFor)!.remindAt ?? null}
          onCancel={() => setReminderFor(null)}
          onSet={(at) => {
            setReminder(reminderFor, at);
            setReminderFor(null);
            setToast({ text: at ? `Reminder set for ${new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : "Reminder removed" });
          }}
        />
      )}
      {findOpen && data && (
        <FindReferences
          onClose={() => setFindOpen(false)}
          onCreateNote={(title, links) => void createReferencesNote(title, links)}
          {...reviewedAsLinks(data.notes, reviewedNotebook(data.notebooks)?.id ?? null)}
          onOpenNote={(id) => {
            setFindOpen(false);
            openNote(id);
          }}
        />
      )}
      {reviewOpen && (
        <ReviewLinks
          onClose={() => setReviewOpen(false)}
          onToast={(text) => setToast({ text })}
          onReviewed={saveReviewNotes}
          hasReviewNote={(id) => {
            const d = dataRef.current;
            const nb = d && reviewedNotebook(d.notebooks);
            return !!(d && nb && findReviewNote(d.notes, nb.id, id));
          }}
        />
      )}
      {historyFor && (
        <HistoryDialog
          noteId={historyFor}
          onClose={() => setHistoryFor(null)}
          onRestore={(v) => {
            const id = historyFor;
            updateNote(id, { title: v.title, content: v.content, text: docText(v.content), thumb: findThumb(v.content), tags: v.tags });
            bumpRev([id]);
            setHistoryFor(null);
            setToast({ text: "Earlier version restored" });
          }}
        />
      )}
      </Suspense>
      {dialog?.kind === "newNotebook" && (
        <PromptDialog
          title="Create new notebook"
          label="Name"
          placeholder="Notebook name"
          confirmText="Create"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => { setDialog(null); createNotebook(name); }}
        />
      )}
      {dialog?.kind === "renameNotebook" && (
        <PromptDialog
          title="Rename notebook"
          label="Name"
          initial={nbName(dialog.id)}
          confirmText="Rename"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            setDialog(null);
            renameNotebook(dialog.id, name);
          }}
        />
      )}
      {dialog?.kind === "deleteNotebook" &&
        (data.notebooks.length <= 1 ? (
          <ConfirmDialog
            title="Can't delete notebook"
            message="You need at least one notebook. Create another notebook first."
            confirmText="OK"
            onCancel={() => setDialog(null)}
            onConfirm={() => setDialog(null)}
          />
        ) : (
          <ConfirmDialog
            title={`Delete “${nbName(dialog.id)}”?`}
            message="The notes in this notebook will be moved to Trash, where you can still restore them."
            confirmText="Delete notebook"
            onCancel={() => setDialog(null)}
            onConfirm={() => { deleteNotebook(dialog.id); setDialog(null); }}
          />
        ))}
      {dialog?.kind === "deleteNote" && (
        <ConfirmDialog
          title="Delete note permanently?"
          message="This note will be deleted forever. This can't be undone."
          confirmText="Delete permanently"
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            const id = dialog.id;
            setData((d) => d && removeNotes(d, [id]));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "stackNotebook" && (
        <PromptDialog
          title={`Add “${nbName(dialog.id)}” to a stack`}
          label="Stack name (pick an existing one or type a new name)"
          placeholder="e.g. Work"
          initial={data.notebooks.find((nb) => nb.id === dialog.id)?.stack ?? ""}
          suggestions={stacksOf(data)}
          confirmText="Add to stack"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            setData((d) => d && setNotebookStack(d, dialog.id, name));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "renameStack" && (
        <PromptDialog
          title="Rename stack"
          label="Name"
          initial={dialog.stack}
          confirmText="Rename"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            setData((d) => d && renameStack(d, dialog.stack, name));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "renameTag" && (
        <PromptDialog
          title={`Rename tag “${dialog.tag}”`}
          label="New name (an existing tag's name merges the two)"
          initial={dialog.tag}
          suggestions={allTags.filter((t) => t !== dialog.tag)}
          confirmText="Rename"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            window.dispatchEvent(new Event("notewell:flush-editor"));
            const to = name.replace(/^#/, "").trim();
            setTimeout(() => {
              setData((d) => d && renameTag(d, dialog.tag, to));
              bumpRev(data.notes.filter((n) => n.tags.includes(dialog.tag)).map((n) => n.id));
              if (view.kind === "tag" && view.tag === dialog.tag) setView({ kind: "tag", tag: to });
            }, 40);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "deleteTag" && (
        <ConfirmDialog
          title={`Delete tag “${dialog.tag}”?`}
          message="The tag is removed from every note. The notes themselves stay; a #tag in the text becomes plain text."
          confirmText="Delete tag"
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            window.dispatchEvent(new Event("notewell:flush-editor"));
            setTimeout(() => {
              setData((d) => d && deleteTag(d, dialog.tag));
              bumpRev(data.notes.filter((n) => n.tags.includes(dialog.tag)).map((n) => n.id));
              if (view.kind === "tag" && view.tag === dialog.tag) setView({ kind: "all" });
            }, 40);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "emptyTrash" && (
        <ConfirmDialog
          title="Empty Trash?"
          message="All notes in Trash will be deleted forever. This can't be undone."
          confirmText="Empty Trash"
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setData((d) => d && removeNotes(d, d.notes.filter((n) => n.trashedAt !== null).map((n) => n.id)));
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

/** A note with nothing in it: no title, no text, no pictures / cards / files, no tags, flags or reminder. */
function isBlankNote(n: Note): boolean {
  if (n.title.trim() || n.text.trim() || n.tags.length || n.starred || n.pinned || n.remindAt) return false;
  const blocks = (n.content as { content?: { type?: string; content?: unknown[] }[] } | null)?.content ?? [];
  return blocks.every((b) => b.type === "paragraph" && !(b.content && b.content.length));
}
