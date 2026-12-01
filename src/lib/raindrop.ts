/**
 * Raindrop.io: search the user's saved links and link them into notes.
 * Desktop: token in the system keychain, calls made natively (src-tauri/src/raindrop.rs).
 * Web/iPhone: token in this browser's localStorage, calls made with fetch (Raindrop allows CORS).
 */
import { useSyncExternalStore } from "react";
import type { JSONContent } from "@tiptap/core";
import { isTauri } from "./storage";

const API = "https://api.raindrop.io/rest/v1/";
const WEB_KEY = "notewell-raindrop-token";

export interface Bookmark {
  id: number;
  title: string;
  link: string;
  excerpt: string;
  cover: string | null;
  domain: string;
  collectionId: number;
  note: string;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

// ---- Connection state (shared by Settings and the editor) ----
let connected = !isTauri && !!localStorage.getItem(WEB_KEY);
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
if (isTauri) {
  invoke<boolean>("raindrop_connected")
    .then((c) => {
      connected = c;
      emit();
    })
    .catch(() => {});
}
export function raindropConnected(): boolean {
  return connected;
}
export function useRaindropConnected(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => connected,
  );
}

export class RaindropError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: "GET" | "PUT", path: string, body?: unknown): Promise<T> {
  let status: number;
  let text: string;
  if (isTauri) {
    const r = await invoke<{ status: number; body: string }>("raindrop_request", {
      method,
      path,
      body: body === undefined ? null : JSON.stringify(body),
    });
    status = r.status;
    text = r.body;
  } else {
    const token = localStorage.getItem(WEB_KEY);
    if (!token) throw new RaindropError(401, "Raindrop.io isn't connected");
    let r: Response;
    try {
      r = await fetch(API + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new RaindropError(0, "Offline");
    }
    status = r.status;
    text = await r.text();
  }
  if (status === 401) throw new RaindropError(401, "Raindrop.io didn't accept the token");
  if (status === 429) throw new RaindropError(429, "Raindrop.io is busy, try again in a minute");
  if (status >= 400) throw new RaindropError(status, `Raindrop.io error ${status}`);
  return JSON.parse(text) as T;
}

/** Saves the token after checking it works. Returns the account name. */
export async function connectRaindrop(token: string): Promise<string> {
  const t = token.trim();
  if (isTauri) await invoke("raindrop_set_token", { token: t });
  else localStorage.setItem(WEB_KEY, t);
  try {
    const r = await call<{ user: { fullName?: string; email?: string } }>("GET", "user");
    connected = true;
    emit();
    return r.user.fullName || r.user.email || "";
  } catch (e) {
    await disconnectRaindrop();
    throw e;
  }
}

export async function disconnectRaindrop(): Promise<void> {
  if (isTauri) await invoke("raindrop_set_token", { token: null });
  else localStorage.removeItem(WEB_KEY);
  collections = null;
  connected = false;
  emit();
}

interface RawItem {
  _id: number;
  title?: string;
  link: string;
  excerpt?: string;
  cover?: string;
  domain?: string;
  note?: string;
  collection?: { $id: number };
}

const toBookmark = (r: RawItem): Bookmark => ({
  id: r._id,
  title: (r.title || r.link).trim(),
  link: r.link,
  excerpt: (r.excerpt ?? "").trim(),
  cover: r.cover || null,
  domain: r.domain || hostnameOf(r.link),
  collectionId: r.collection?.$id ?? -1,
  note: r.note ?? "",
});

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Searches all saved links (Raindrop's own search: title, link, tags, notes, page text). Empty = newest. */
export async function searchBookmarks(query: string): Promise<Bookmark[]> {
  const q = query.trim();
  const params = new URLSearchParams({ perpage: "8", sort: q ? "score" : "-created" });
  if (q) params.set("search", q);
  const r = await call<{ items: RawItem[] }>("GET", `raindrops/0?${params}`);
  return r.items.map(toBookmark);
}

// ---- Collection names (fetched once per session) ----
let collections: Promise<Map<number, string>> | null = null;
export function collectionNames(): Promise<Map<number, string>> {
  if (!collections) {
    collections = Promise.all([
      call<{ items: { _id: number; title: string }[] }>("GET", "collections"),
      call<{ items: { _id: number; title: string }[] }>("GET", "collections/childrens"),
    ]).then(([a, b]) => {
      const m = new Map<number, string>([[-1, "Unsorted"]]);
      [...a.items, ...b.items].forEach((c) => m.set(c._id, c.title));
      return m;
    });
    collections.catch(() => (collections = null));
  }
  return collections;
}

/**
 * Notes back in Raindrop: adds a line "Notewell: <note title>" to the bookmark's own note (once per
 * note title), so Raindrop shows which notes use it. Best effort: failures are ignored.
 */
export async function noteLinkInRaindrop(id: number, noteTitle: string): Promise<void> {
  try {
    const line = `Notewell: ${noteTitle.trim() || "Untitled"}`;
    const r = await call<{ item: RawItem }>("GET", `raindrop/${id}`);
    const note = r.item.note ?? "";
    if (note.split("\n").some((l) => l.trim() === line)) return;
    await call("PUT", `raindrop/${id}`, { note: note.trim() ? `${note.trimEnd()}\n${line}` : line });
  } catch {}
}

// ---- Which notes use a saved link (for "Also in" on each card) ----
export interface NoteRef {
  id: string;
  title: string;
  trashed: boolean;
  content: JSONContent | null;
}
let notesSource: () => NoteRef[] = () => [];
export function setRaindropNotesSource(fn: () => NoteRef[]) {
  notesSource = fn;
}
const idCache = new WeakMap<object, number[]>();
export function raindropIdsIn(content: JSONContent | null): number[] {
  if (!content) return [];
  let ids = idCache.get(content);
  if (!ids) {
    const out = new Set<number>();
    const walk = (n: JSONContent) => {
      if (n.type === "linkPreview" && n.attrs?.raindropId != null) out.add(Number(n.attrs.raindropId));
      n.content?.forEach(walk);
    };
    walk(content);
    ids = [...out];
    idCache.set(content, ids);
  }
  return ids;
}
/** Other (not trashed) notes that link this saved link. */
export function notesWithBookmark(id: number, exceptNoteId: string | null): { id: string; title: string }[] {
  return notesSource()
    .filter((n) => !n.trashed && n.id !== exceptNoteId && raindropIdsIn(n.content).includes(id))
    .map((n) => ({ id: n.id, title: n.title.trim() || "Untitled" }));
}
