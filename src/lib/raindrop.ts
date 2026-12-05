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
  tags: string[];
  /** When it was saved (ISO date). */
  created: string;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

// ---- Connection state (shared by Settings and the editor) ----
let connected = !isTauri && typeof localStorage !== "undefined" && !!localStorage.getItem(WEB_KEY);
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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A dropped connection, "busy" or a server hiccup: worth trying again. */
const isTransient = (e: unknown) =>
  e instanceof RaindropError ? e.status === 0 || e.status === 429 || e.status >= 500 : /offline|error sending request|timed? ?out|connection/i.test(String(e));

/** Reads (GET) are tried up to 4 times (after 1, 3 and 8 s; 20 s when Raindrop says it's busy). */
async function call<T>(method: "GET" | "PUT" | "DELETE" | "POST", path: string, body?: unknown): Promise<T> {
  if (method !== "GET") return callOnce<T>(method, path, body);
  const delays = [1000, 3000, 8000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await callOnce<T>(method, path, body);
    } catch (e) {
      if (attempt >= delays.length || !isTransient(e)) throw e;
      await wait(e instanceof RaindropError && e.status === 429 ? 20000 : delays[attempt]);
    }
  }
}

async function callOnce<T>(method: "GET" | "PUT" | "DELETE" | "POST", path: string, body?: unknown): Promise<T> {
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
  tags?: string[];
  created?: string;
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
  tags: r.tags ?? [],
  created: r.created ?? "",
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

/** Tag on saved links that are used in a Notewell note (searchable in Raindrop: #in-notewell). */
export const IN_NOTEWELL_TAG = "in-notewell";

/**
 * Lines older versions wrote into a bookmark's note ("Notewell: <note title>"). They're removed
 * whenever Notewell updates a bookmark, so the note only holds your own remarks.
 */
const OLD_NOTEWELL_LINE = /^Notewell: .*$/;
export function withoutNotewellLines(note: string): string {
  return note
    .split("\n")
    .filter((l) => !OLD_NOTEWELL_LINE.test(l.trim()))
    .join("\n")
    .trim();
}

/**
 * A saved link was linked in a note: tag it "in-notewell" in Raindrop (and tidy away old
 * "Notewell: …" note lines). Best effort: failures are ignored.
 */
export async function markInNotewell(id: number): Promise<void> {
  try {
    const r = await call<{ item: RawItem }>("GET", `raindrop/${id}`);
    const tags = r.item.tags ?? [];
    const note = r.item.note ?? "";
    const cleanNote = withoutNotewellLines(note);
    const body: { tags?: string[]; note?: string } = {};
    if (!tags.includes(IN_NOTEWELL_TAG)) body.tags = [...tags, IN_NOTEWELL_TAG];
    if (cleanNote !== note.trim()) body.note = cleanNote;
    if (body.tags || body.note !== undefined) await call("PUT", `raindrop/${id}`, body);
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
      if ((n.type === "linkPreview" || n.type === "embed") && n.attrs?.raindropId != null) out.add(Number(n.attrs.raindropId));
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

// ---- Review mode (components/ReviewLinks.tsx) ----

/** One page of saved links (50), newest first. collectionId 0 = all. */
export async function bookmarksPage(page: number, collectionId = 0, search = ""): Promise<{ items: Bookmark[]; done: boolean }> {
  const params = new URLSearchParams({ perpage: "50", page: String(page), sort: "-created" });
  // Raindrop's own search syntax, e.g. "#g/hiphop #m/upbeat" (all of them) or a word.
  if (search.trim()) params.set("search", search.trim());
  const r = await call<{ items: RawItem[] }>("GET", `raindrops/${collectionId}?${params}`);
  const items = r.items.map(toBookmark);
  return { items, done: items.length < 50 };
}

/**
 * Saves a link's tags. Only tags in the review scheme (recognised by `isSchemeTag`) are replaced; any
 * other tags on the link stay. An optional line is added to the link's own note in Raindrop.
 */
export async function saveReviewTags(
  b: Bookmark,
  schemeTags: string[],
  isSchemeTag: (t: string) => boolean,
  noteLine?: string,
  /** Also move the link to this collection (same request). */
  moveToCollection?: number | null,
): Promise<string[]> {
  const tags = [...new Set([...b.tags.filter((t) => !isSchemeTag(t)), ...schemeTags])];
  const body: { tags: string[]; note?: string; collection?: { $id: number } } = { tags };
  const line = noteLine?.trim();
  const kept = withoutNotewellLines(b.note);
  if (line) body.note = kept ? `${kept}\n${line}` : line;
  else if (kept !== b.note.trim()) body.note = kept;
  if (moveToCollection != null && moveToCollection !== b.collectionId) body.collection = { $id: moveToCollection };
  await call("PUT", `raindrop/${b.id}`, body);
  return tags;
}

/** A collection's id by its exact name (case and surrounding spaces ignored), or null if there isn't one. */
export async function collectionIdByName(name: string): Promise<number | null> {
  const want = name.trim().toLowerCase();
  const find = (m: Map<number, string>) => [...m].find(([id, title]) => id !== -1 && title.trim().toLowerCase() === want)?.[0] ?? null;
  const found = find(await collectionNames());
  if (found != null) return found;
  // Names are remembered for the session: re-check once, in case the collection was just created.
  collections = null;
  return find(await collectionNames());
}

/** A collection's id by name; creates it (at the top level) when there's none. */
export async function ensureCollection(name: string): Promise<number> {
  const found = await collectionIdByName(name);
  if (found != null) return found;
  const r = await call<{ item: { _id: number } }>("POST", "collection", { title: name });
  collections = null;
  return r.item._id;
}

export interface TagCount {
  name: string;
  /** How many links have this tag. */
  count: number;
}

/** All tags in the user's Raindrop, with how many links use each (for their own review options). */
export async function allTags(): Promise<TagCount[]> {
  const r = await call<{ items: { _id: string; count?: number }[] }>("GET", "tags");
  return r.items.map((t) => ({ name: t._id, count: t.count ?? 0 }));
}

/** Removes a tag from every link in Raindrop (the links themselves stay). Can't be undone. */
export async function deleteTagEverywhere(name: string): Promise<void> {
  // No collection id = every collection (Raindrop docs: the id only narrows it down).
  await call("DELETE", "tags", { tags: [name] });
}

/** Moves a link to Raindrop's Trash (it can be restored there). */
export async function trashBookmark(id: number): Promise<void> {
  await call("DELETE", `raindrop/${id}`);
}

/**
 * Duplicates: keeps `keep`, gives it the tags and notes of the others (nothing is lost), and moves
 * the others to Raindrop's Trash.
 */
export async function mergeDuplicates(keep: Bookmark, others: Bookmark[]): Promise<Bookmark> {
  const tags = [...new Set([keep, ...others].flatMap((b) => b.tags))];
  const lines: string[] = [];
  for (const b of [keep, ...others]) {
    for (const line of withoutNotewellLines(b.note).split("\n")) {
      if (line.trim() && !lines.includes(line)) lines.push(line);
    }
  }
  const note = lines.join("\n");
  await call("PUT", `raindrop/${keep.id}`, { tags, note });
  for (const o of others) await trashBookmark(o.id);
  return { ...keep, tags, note };
}
