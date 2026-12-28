/**
 * iPhone app: everything between the page and the native SwiftUI frame (lib/nativeShell.ts, src-tauri/native-ios), and the
 * notewell:// links (widgets, share sheet, bookmark button — the desktop apps get those too).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppData, Note, SortMode, View } from "../types";
import { isNativeIOS, isTauri } from "../lib/storage";
import { relativeDate } from "../lib/util";
import { nativeThumb, onNativeThumbs } from "../lib/nativeThumbs";
import { applyDynamicType, pushNative, startLinks, startNative, type NativeAction, type NativePlace, type NativeRow } from "../lib/nativeShell";
import { groupLabel } from "../components/NoteList";
import type { SyncEngine } from "../sync/engine";
import type { DropboxStatus } from "../sync/dropbox";
import { removeNotes } from "../sync/merge";
import { syncLabel } from "../components/Sidebar";
import { setNativeKeyboard } from "../lib/viewport";
import { useRaindropConnected } from "../lib/raindrop";
import { ACCENTS, getPrefs, setPrefs, usePrefs, type Accent } from "../lib/prefs";
import { attachmentHit, parseSearch } from "../lib/search";
import { templatesNotebook } from "../lib/templates";
import { unreadNotebook } from "../lib/unread";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { SyncUi, Toast } from "./types";

interface Ctx {
  data: AppData | null;
  dataRef: RefObject<AppData | null>;
  setData: Dispatch<SetStateAction<AppData | null>>;
  view: View;
  setView: (v: View) => void;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  search: string;
  setSearch: (s: string) => void;
  sort: SortMode;
  now: number;
  nativeShell: boolean;
  setNativeShell: (on: boolean) => void;
  nativeOpen: RefObject<boolean>;
  setMobilePane: (pane: "list" | "editor") => void;
  visibleNotes: Note[];
  allTags: string[];
  reminders: Note[];
  toast: Toast | null;
  setToast: (t: Toast | null) => void;
  dbx: DropboxStatus;
  syncUi: SyncUi;
  engineRef: RefObject<SyncEngine | null>;
  createNote: () => void;
  saveToUnread: (url: string, title: string | null) => void;
  toggleFlag: (id: string, flag: "starred" | "pinned") => void;
  trashNote: (id: string) => void;
  restoreNote: (id: string) => void;
  duplicateNote: (id: string) => void;
  saveAsTemplate: (id: string) => void;
  setReminderFor: (id: string | null) => void;
  setHistoryFor: (id: string | null) => void;
  setReviewOpen: (open: boolean) => void;
  setFindOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  openSettings: () => void;
}

export function useNativeFrame(ctx: Ctx) {
  const { data, dataRef, setData, view, setView, selectedId, setSelectedId, search, setSearch, sort, now, nativeShell, setNativeShell, nativeOpen, setMobilePane, visibleNotes, allTags, reminders, toast, setToast, dbx, syncUi, engineRef, createNote, saveToUnread, toggleFlag, trashNote, restoreNote, duplicateNote, saveAsTemplate, setReminderFor, setHistoryFor, setReviewOpen, setFindOpen, setDrawerOpen, openSettings } = ctx;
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
        openSettings();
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
  return { nativeColumn };
}

/** A note with nothing in it: no title, no text, no pictures / cards / files, no tags, flags or reminder. */
function isBlankNote(n: Note): boolean {
  if (n.title.trim() || n.text.trim() || n.tags.length || n.starred || n.pinned || n.remindAt) return false;
  const blocks = (n.content as { content?: { type?: string; content?: unknown[] }[] } | null)?.content ?? [];
  return blocks.every((b) => b.type === "paragraph" && !(b.content && b.content.length));
}
