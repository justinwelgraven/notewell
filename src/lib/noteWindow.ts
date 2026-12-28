/**
 * Notes in a window of their own (double-click in the list). Like the quick note window, such a window never saves:
 * it sends its changes to the main window, which owns the data, and shows what the main window sends back.
 * Desktop app: Tauri events between windows; in a browser: a BroadcastChannel (also used for testing).
 */
import type { Note, Notebook } from "../types";
import { isTauri } from "./storage";

/** Main → note window. */
export interface NoteState {
  /** Null: deleted for good. */
  note: Note | null;
  /** The last change from this window the main window had applied. */
  seq: number;
  notebooks: Notebook[];
  allTags: string[];
  backlinks: { id: string; title: string }[];
  /** Dropbox connected (version history). */
  history: boolean;
  /** Titles for the "[[" list; only in answer to "ready". */
  index?: { id: string; title: string; trashed: boolean }[];
}

/** Note window → main. */
export type NoteAction =
  | { kind: "star" | "pin" | "trash" | "restore" | "duplicate" | "template" | "delete" }
  | { kind: "remind"; at: number | null }
  | { kind: "tag"; tag: string }
  | { kind: "open"; id: string }
  | { kind: "picture"; id: string };

export interface ToMain {
  "note-window-ready": { id: string };
  "note-window-patch": { id: string; seq: number; patch: Partial<Note> };
  "note-window-action": { id: string; action: NoteAction };
  "note-window-closed": { id: string };
}

/** The note this window shows, or null when it isn't a note window. */
export function noteWindowId(): string | null {
  const meta = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__;
  const label = meta?.metadata?.currentWindow?.label;
  if (label?.startsWith("note-")) return label.slice(5);
  return isTauri ? null : new URLSearchParams(location.search).get("note");
}

export async function openNoteWindow(id: string, title: string): Promise<void> {
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_note_window", { id, title: title.trim() || "Untitled" });
  } else window.open(`${location.pathname}?note=${encodeURIComponent(id)}`, `note-${id}`, "popup,width=780,height=820");
}

const channel = !isTauri && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("notewell-windows") : null;
// One at a time, so changes arrive in the order they were made.
let queue: Promise<unknown> = Promise.resolve();

function send(to: string, type: string, payload: unknown): Promise<void> {
  if (channel) {
    channel.postMessage({ to, type, payload });
    return Promise.resolve();
  }
  const run = queue.then(async () => {
    const { emitTo } = await import("@tauri-apps/api/event");
    await emitTo(to, type, payload);
  });
  queue = run.catch((e) => console.warn("Note window:", e));
  return run;
}

function on<T>(self: string, type: string, cb: (payload: T) => void): () => void {
  if (channel) {
    const h = (e: MessageEvent) => e.data?.to === self && e.data.type === type && cb(e.data.payload as T);
    channel.addEventListener("message", h);
    return () => channel.removeEventListener("message", h);
  }
  const off = import("@tauri-apps/api/event").then(({ listen }) => listen<T>(type, (e) => cb(e.payload)));
  return () => void off.then((f) => f());
}

export const sendToMain = <K extends keyof ToMain>(type: K, payload: ToMain[K]) => send("main", type, payload);
export const onFromWindow = <K extends keyof ToMain>(type: K, cb: (p: ToMain[K]) => void) => on("main", type, cb);
export const sendToWindow = (id: string, state: NoteState) => send(`note-${id}`, "note-window-state", state);
export const onFromMain = (id: string, cb: (s: NoteState) => void) => on(`note-${id}`, "note-window-state", cb);
