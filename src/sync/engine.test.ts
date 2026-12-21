/** The sync engine and the picture store against a fake Dropbox and a fake IndexedDB. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppData, Note } from "../types";

const db = new Map<string, unknown>();
const tick = () => new Promise((r) => setTimeout(r, 2));
vi.mock("../lib/idb", () => ({
  idbGet: async (k: string, s = "kv") => (await tick(), structuredClone(db.get(`${s}/${k}`))),
  idbSet: async (k: string, v: unknown, s = "kv") => (await tick(), void db.set(`${s}/${k}`, structuredClone(v))),
  idbDelete: async (k: string, s = "kv") => void db.delete(`${s}/${k}`),
  idbKeys: async (s: string) => [...db.keys()].filter((k) => k.startsWith(`${s}/`)).map((k) => k.slice(s.length + 1)),
  idbGetAll: async () => [],
  idbBatch: async () => {},
}));

const box = { online: true, files: new Map<string, string>(), lists: 0, uploads: [] as string[], refuse: "" };
vi.mock("./dropbox", () => {
  class DropboxError extends Error {
    constructor(public status: number, public summary: string, public offline = false) {
      super(summary);
    }
    is(p: string) {
      return this.summary.startsWith(p);
    }
  }
  return {
    DropboxError,
    longpoll: () => new Promise(() => {}),
    rpc: async (endpoint: string, arg: { path?: string }) => {
      if (!endpoint.startsWith("files/list_folder")) return void box.files.delete(arg.path!);
      box.lists++;
      if (!box.online) throw new DropboxError(0, "offline", true);
      return { entries: [...box.files.keys()].map((p) => ({ ".tag": "file", path_display: p, path_lower: p, rev: "r1" })), cursor: "c", has_more: false };
    },
    download: async (p: string) => ({ text: box.files.get(p)!, meta: { rev: "r1" } }),
    upload: async (p: string, text: string) => {
      if (box.refuse && p.includes(box.refuse)) throw new DropboxError(400, "path/malformed_path");
      box.uploads.push(p);
      box.files.set(p, text);
      return { rev: "r2" };
    },
  };
});

const page = Object.assign(new EventTarget(), {
  setTimeout: (f: () => void, ms: number) => globalThis.setTimeout(f, ms),
  clearTimeout: (t: number) => globalThis.clearTimeout(t),
});
vi.stubGlobal("window", page);
vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));

const { SyncEngine } = await import("./engine");
const images = await import("../lib/images");

const note = (id: string, over: Partial<Note> = {}): Note => ({
  id, title: id, content: null, text: "", thumb: null, notebookId: "nb", tags: [], starred: false, trashedAt: null, createdAt: 1, updatedAt: 1, ...over,
});
let data: AppData;
let state = "";
const engine = () => new SyncEngine(() => data, (f) => void (data = f(data)), (s) => void (state = s.state), () => {});

beforeEach(() => {
  db.clear();
  Object.assign(box, { online: true, files: new Map(), lists: 0, uploads: [], refuse: "" });
  data = { version: 1, notes: [], notebooks: [{ id: "nb", name: "A", createdAt: 1 }], defaultNotebookId: "nb", notebooksUpdatedAt: 5 };
});
afterEach(() => void vi.useRealTimers());

const syncOnce = async () => {
  const e = engine();
  e.start();
  await e.syncNow();
  e.stop();
};

it("skips a damaged file and syncs the rest", async () => {
  box.files.set("/notes/bad.json", "{oops");
  box.files.set("/notes/good.json", JSON.stringify(note("good")));
  await syncOnce();
  expect(state).toBe("synced");
  expect(data.notes.map((n) => n.id)).toEqual(["good"]);
});

it("repairs a damaged file with the version on this device", async () => {
  data.notes = [note("n")];
  data.sync = { cursor: "c", notes: { n: { rev: "r0", at: 1 } }, deleted: [], notebooksRev: "r1", notebooksAt: 5 };
  box.files.set("/notes/n.json", "");
  await syncOnce();
  expect(JSON.parse(box.files.get("/notes/n.json")!).id).toBe("n");
  expect(data.notes).toHaveLength(1);
});

it("uploads the notebook list before the notes", async () => {
  data.notes = [note("n")];
  await syncOnce();
  expect(box.uploads).toEqual(["/notebooks.json", "/notes/n.json"]);
});

it("a picture Dropbox refuses doesn't hold up the notes", async () => {
  await images.addImageData("data:x", "pic");
  data.notes = [note("n")];
  box.refuse = "pic";
  await syncOnce();
  expect(box.files.has("/notes/n.json")).toBe(true);
  expect(state).toBe("error");
  expect(await images.pendingImageUploads()).toEqual(["pic"]);
});

it("keeps one retry going while offline, however often syncing was tried", async () => {
  vi.useFakeTimers();
  box.online = false;
  const e = engine();
  e.start();
  for (let i = 0; i < 10; i++) {
    void e.syncNow();
    await vi.advanceTimersByTimeAsync(100);
  }
  box.lists = 0;
  await vi.advanceTimersByTimeAsync(60_000);
  e.stop();
  expect(box.lists).toBeLessThanOrEqual(3);
  expect(box.lists).toBeGreaterThanOrEqual(2);
});

it("never loses a picture added while another finishes uploading", async () => {
  for (let delay = 0; delay < 12; delay++) {
    db.clear();
    await images.addImageData("x", "old");
    const add = images.addImageData("y", "new");
    await new Promise((r) => setTimeout(r, delay));
    await Promise.all([add, images.markImageUploaded("old")]);
    expect(await images.pendingImageUploads()).toEqual(["new"]);
  }
});

it("removes pictures only after 30 days without a note using them", async () => {
  const day = 86_400_000;
  for (const id of ["used", "gone", "back", "waiting"]) await images.addImageData("x", id);
  for (const id of ["used", "gone", "back"]) await images.markImageUploaded(id);
  const remote: string[] = [];
  const run = (used: string[], at: number) => images.cleanUpPictures(new Set(used), async (id) => void remote.push(id), at);
  expect(await run(["used"], 0)).toEqual([]);
  expect(await run(["used", "back"], 20 * day)).toEqual([]);
  expect(await run(["used"], 31 * day)).toEqual(["gone"]); // "back" was used again on day 20: counts from day 31
  expect(remote).toEqual(["gone"]);
  expect(await images.localImage("waiting")).toBe("x"); // never uploaded: left alone
});
