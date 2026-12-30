import { fromIso } from "./lib/dates";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppData, Note, NoteFilter, SortMode, View } from "./types";
import { isTauri, loadData, loadNotice, onAppClose, openQuickNote, saveData } from "./lib/storage";
import { listen } from "@tauri-apps/api/event";
import { Resizer, useStoredNumber } from "./components/Resizer";
import { docText, findThumb, seedData, uid } from "./lib/util";
import { pushNative, type UpcomingReminder } from "./lib/nativeShell";
import Sidebar from "./components/Sidebar";
import NoteList from "./components/NoteList";
import EditorPane from "./components/EditorPane";
import { Icon } from "./components/Icon";
import {
  cancelCodeSignIn,
  pendingCodeSignIn,
} from "./sync/dropbox";
import { dedupeStarterNotebooks, removeNotes } from "./sync/merge";
import NoteActions from "./components/NoteActions";
import Rail from "./components/Rail";
import { syncLabel } from "./components/Sidebar";
import { checkForUpdate, type AvailableUpdate } from "./lib/updater";
import { watchWebUpdates } from "./lib/webUpdate";
import { useLayoutMode } from "./lib/viewport";
import ErrorBoundary from "./components/ErrorBoundary";
// Screens and dialogs that are opened now and then load when first opened, so the app starts with less to read.
const ShortcutsDialog = lazy(() => import("./components/ShortcutsDialog"));
const QuickSwitcher = lazy(() => import("./components/QuickSwitcher"));
const DropboxCodeDialog = lazy(() => import("./components/DropboxCodeDialog"));
const HistoryDialog = lazy(() => import("./components/HistoryDialog"));
const ReviewLinks = lazy(() => import("./components/ReviewLinks"));
const ReminderDialog = lazy(() => import("./components/ReminderDialog"));
const SettingsDialog = lazy(() => import("./components/SettingsDialog"));
const FindReferences = lazy(() => import("./components/FindReferences"));
import { linkedNoteIds, setCurrentNoteForLinks, setNoteLinkSource } from "./editor/NoteLink";
import { setRaindropNotesSource } from "./lib/raindrop";
import { getPrefs, setPrefs, usePrefs } from "./lib/prefs";
import TabBar from "./components/TabBar";
import NewTab from "./components/NewTab";
import { savedTabs, useTabs } from "./app/useTabs";
import { useNoteWindows } from "./app/useNoteWindows";
import { openNoteWindow } from "./lib/noteWindow";
import { loadImage } from "./lib/images";
import { isEmptySearch, matchesSearch, parseSearch } from "./lib/search";
import { fillContent, fillPlaceholders, TEMPLATES, templatesNotebook, templatesOf } from "./lib/templates";
import { findSavedPage, samePage, savedPageNote, UNREAD, unreadNotebook } from "./lib/unread";
import { canFetchPages } from "./lib/recognize";
import type { JSONContent } from "@tiptap/core";
import { findReviewNote, reviewedAsLinks, reviewedNotebook } from "./lib/reviewedNotes";
import { parseEmbed } from "./lib/embeds";
import { removeStack, setNotebookStack } from "./lib/organize";
import AppDialogs from "./app/AppDialogs";
import { backupActions } from "./app/backupActions";
import { reviewNoteActions } from "./app/reviewNotes";
import type { Dialog, Toast } from "./app/types";
import { useDropboxSync } from "./app/useDropboxSync";
import { useNativeFrame } from "./app/useNativeFrame";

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

/** Brings the main window to the front (it may be hidden in the tray). */
async function showMainWindow() {
  if (!isTauri) return window.focus();
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  await w.unminimize();
  await w.show();
  await w.setFocus();
}

const TRASH_DAYS = 30;
const SB_DEFAULT = 240;
const LIST_DEFAULT = 340;

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [view, setView] = useState<View>({ kind: "all" });
  const [selectedId, setSelectedId] = useState<string | null>(() => savedTabs().active);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortMode>(() => (localStorage.getItem("notewell-sort") as SortMode) || "updated");
  const [focusMode, setFocusMode] = useState(false);
  /** Desktop: a second note shown next to the open one ("Open side by side"). */
  const [sideId, setSideId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const prefs = usePrefs();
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
    // The app's clock stands still while the window is hidden or minimized (energy) and is right again when it's back.
    const tick = () => document.visibilityState === "visible" && setNow(Date.now());
    const t = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const [findOpen, setFindOpen] = useState(false);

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
      listen<string>("quick-note-open", ({ payload: id }) => {
        setView({ kind: "all" });
        setSearch("");
        setSelectedId(id);
        void showMainWindow();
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
  const { dbx, syncStatus, syncUi, engineRef, loaded, connecting, awaitingCode, setAwaitingCode, syncError, setSyncError } = useDropboxSync({
    data,
    dataRef,
    setData,
    bumpRev,
  });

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

  // ---- Tabs (desktop) ----
  const tabs = useTabs(data?.notes, selectedId, setSelectedId);

  const blankTab = tabs.blank && layout === "wide";

  // Keep a valid selection when the list changes.
  const listKey = JSON.stringify([view, search, noteFilter]);
  const lastListKey = useRef(listKey);
  useEffect(() => {
    if (!data) return;
    const otherList = lastListKey.current !== listKey;
    lastListKey.current = listKey;
    if (layout === "wide") {
      const cur = data.notes.find((n) => n.id === selectedId);
      const ok = !!cur && (cur.trashedAt === null || view.kind === "trash");
      // The open note stays open when it only left this list (moved, unstarred, …), and while browsing with several tabs.
      if (ok && (!otherList || tabs.tabs.length > 1 || tabs.blank)) return;
      // Moved to the Trash: on to the next tab.
      if (!ok && selectedId && !otherList && tabs.tabs.length > 1 && tabs.tabs.some((n) => n.id === selectedId)) return tabs.close(selectedId);
    }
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
    tabs.pick(id);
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
      } else if (mod && !e.shiftKey && !e.altKey && key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      } else if (e.key === "F9" && layout === "wide") {
        e.preventDefault();
        setPrefs({ showSidebar: !getPrefs().showSidebar });
      } else if (mod && !e.shiftKey && !e.altKey && key === "t" && layout === "wide") {
        e.preventDefault();
        tabs.openBlank();
      } else if (e.ctrlKey && e.key === "Tab" && layout === "wide") {
        e.preventDefault();
        if (tabs.blank) tabs.closeBlank();
        else tabs.step(e.shiftKey ? -1 : 1);
      } else if (mod && !e.shiftKey && !e.altKey && key === "w" && blankTab) {
        e.preventDefault();
        tabs.closeBlank();
      } else if (mod && !e.shiftKey && !e.altKey && key === "w" && layout === "wide" && tabs.tabs.length > 1 && selectedId) {
        e.preventDefault();
        tabs.close(selectedId);
      } else if (e.key === "F11") {
        e.preventDefault();
        setFocusMode((f) => !f);
      } else if (e.key === "Escape" && focusMode && !document.querySelector(".modal, .dropdown-panel")) {
        setFocusMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [createNote, focusMode, layout, selectedId, tabs]);

  // ---- Note list keyboard: arrows, Enter, Delete/Backspace ----
  const listRef = useRef<HTMLDivElement>(null);
  /** A short message at the bottom; `undo` is its button (labelled "Undo", or `actionLabel`). */
  const [toast, setToast] = useState<Toast | null>(null);
  useEffect(() => {
    const onToast = (e: Event) => setToast({ text: String((e as CustomEvent).detail) });
    window.addEventListener("notewell:toast", onToast);
    return () => window.removeEventListener("notewell:toast", onToast);
  }, []);

  // ---- Backup & export; saved links as notes ----
  const backupUi = backupActions({ dataRef, setData, saveNow, bumpRev, setToast });
  const { saveReviewNotes, createReferencesNote } = reviewNoteActions({
    dataRef, setData, data, bumpRev, updateNote, setView, setSearch, setSelectedId, setMobilePane, setFindOpen, setToast,
  });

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
  }, [selectedId, !!data]);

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

  // ---- iPhone app: native frame, and notewell:// links ----
  const { nativeColumn } = useNativeFrame({
    data, dataRef, setData, view, setView, selectedId, setSelectedId,
    search, setSearch, sort, now, nativeShell, setNativeShell, nativeOpen,
    setMobilePane, visibleNotes, allTags, reminders, toast, setToast, dbx,
    syncUi, engineRef, createNote, saveToUnread, toggleFlag, trashNote, restoreNote,
    duplicateNote, saveAsTemplate, setReminderFor, setHistoryFor, setReviewOpen, setFindOpen, setDrawerOpen,
    openSettings: () => setSettingsOpen(true),
  });

  // ---- Notes in their own window (desktop) ----
  const openWindow = (id: string) => {
    window.dispatchEvent(new Event("notewell:flush-editor"));
    openNoteWindow(id, data?.notes.find((n) => n.id === id)?.title ?? "").catch((e) => setToast({ text: `Couldn't open the window: ${String(e).slice(0, 120)}` }));
  };
  useNoteWindows({
    data, allTags, history: !!dbx.connected, updateNote, bumpRev,
    onAction: (id, a) => {
      if (a.kind === "star") toggleFlag(id, "starred");
      else if (a.kind === "pin") toggleFlag(id, "pinned");
      else if (a.kind === "trash") trashNote(id);
      else if (a.kind === "restore") restoreNote(id);
      else if (a.kind === "duplicate") duplicateNote(id);
      else if (a.kind === "template") saveAsTemplate(id);
      else if (a.kind === "delete") setData((d) => d && removeNotes(d, [id]));
      else if (a.kind === "remind") setReminder(id, a.at);
      else if (a.kind === "picture") void loadImage(a.id).catch(() => {});
      else if (a.kind === "tag") {
        setSearch("");
        setView({ kind: "tag", tag: a.tag });
        void showMainWindow();
      } else if (a.kind === "open") {
        openNote(a.id);
        void showMainWindow();
      }
    },
  });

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
  const showSidebar = compact ? drawerOpen : !focusMode && prefs.showSidebar;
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
          onSettings={() => {
            setDrawerOpen(false);
            setSettingsOpen(true);
          }}
          onHide={compact ? undefined : () => setPrefs({ showSidebar: false })}
        />
      )}
      {showSidebar && !compact && (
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
          onSearch={compact || !prefs.showSidebar ? setSearch : undefined}
          searchRef={!compact && !prefs.showSidebar ? searchRef : undefined}
          touch={compact}
          grouped={!compact && prefs.groupNotes && view.kind !== "reminders"}
          onNew={compact ? undefined : createNote}
          onOpenTab={layout === "wide" ? tabs.openInTab : undefined}
          onOpenWindow={compact ? undefined : openWindow}
          onShowSidebar={!compact && !prefs.showSidebar ? () => setPrefs({ showSidebar: true }) : undefined}
          onNoteMenu={(id, at) => setNoteMenu({ id, at })}
          sync={
            dbx.connected
              ? { label: syncLabel(syncUi), state: syncStatus?.state ?? "syncing", onSync: () => engineRef.current?.syncNow() }
              : undefined
          }
          listRef={listRef}
          onListKey={onListKey}
          title={search ? `Search results` : header.title}
          notes={visibleNotes}
          selectedId={blankTab ? null : selectedId}
          onSelect={(id) => {
            tabs.pick(id);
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
      <div className="editor-col">
      {layout === "wide" && !nativeShell && tabs.tabs.length > 0 && (
        <TabBar
          tabs={tabs.tabs}
          activeId={selectedId}
          blank={blankTab}
          onCloseBlank={tabs.closeBlank}
          onSelect={tabs.pick}
          onClose={tabs.close}
          onReorder={tabs.reorder}
          onOpenWindow={openWindow}
          onNew={tabs.openBlank}
        />
      )}
      {blankTab ? (
        <NewTab
          notes={data.notes}
          notebooks={data.notebooks}
          onOpen={tabs.pick}
          onNewNote={createNote}
          onClose={tabs.closeBlank}
        />
      ) : !showEditor ? null : selected ? (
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
              setToast({ text: "Note moved to Trash", undo: () => { restoreNote(id); if (layout === "wide" && tabs.tabs.length > 1) tabs.openInTab(id); else setSelectedId(id); } });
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
      </div>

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
              onOpenTab={layout === "wide" && n.id !== selectedId ? () => tabs.openInTab(n.id) : undefined}
              onOpenWindow={compact ? undefined : () => openWindow(n.id)}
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
      {settingsOpen && (
        <SettingsDialog
          onClose={() => setSettingsOpen(false)}
          wide={!compact}
          notebooks={[...data.notebooks].sort((a, b) => a.name.localeCompare(b.name))}
          defaultNotebookId={data.defaultNotebookId}
          onDefaultNotebook={(id) => setData((d) => d && { ...d, defaultNotebookId: id })}
          sort={sort}
          onSort={setSort}
          onQuickNote={isTauri ? openQuickNote : undefined}
          sync={syncUi}
          backup={backupUi}
          counts={{ notes: data.notes.filter((n) => n.trashedAt === null).length, notebooks: data.notebooks.length, tags: allTags.length }}
          onCheckUpdate={
            isTauri
              ? async () => {
                  const u = await checkForUpdate(true);
                  if (u) setUpdate(u);
                  return u?.version ?? "none";
                }
              : undefined
          }
        />
      )}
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
          onOpen={(id) => {
            setShowSwitcher(false);
            openNote(id);
          }}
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
      <AppDialogs
        {...{ dialog, setDialog, data, setData, view, setView, allTags, nbName, bumpRev, createNotebook, renameNotebook, deleteNotebook }}
      />
    </div>
  );
}
