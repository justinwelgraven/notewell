/** Main window's side of notes in their own window (lib/noteWindow.ts): applies their changes, sends them updates. */
import { useEffect, useRef } from "react";
import type { AppData, Note } from "../types";
import { linkedNoteIds } from "../editor/NoteLink";
import { onFromWindow, sendToWindow, type NoteAction } from "../lib/noteWindow";

interface Ctx {
  data: AppData | null;
  allTags: string[];
  history: boolean;
  updateNote: (id: string, patch: Partial<Note>) => void;
  bumpRev: (ids: string[]) => void;
  onAction: (id: string, a: NoteAction) => void;
}

export function useNoteWindows(ctx: Ctx) {
  const latest = useRef(ctx);
  latest.current = ctx;
  /** Open note windows: the last change applied from each, and the note as last sent. */
  const open = useRef(new Map<string, { seq: number; note?: Note | null; notebooks?: unknown; tags?: unknown; history?: boolean }>());

  const push = (id: string, all: boolean) => {
    const { data, allTags, history } = latest.current;
    const w = open.current.get(id);
    if (!w || !data) return;
    const note = data.notes.find((n) => n.id === id) ?? null;
    if (!all && w.note === note && w.notebooks === data.notebooks && w.history === history) return;
    Object.assign(w, { note, notebooks: data.notebooks, history });
    void sendToWindow(id, {
      note,
      seq: w.seq,
      notebooks: [...data.notebooks].sort((a, b) => a.name.localeCompare(b.name)),
      allTags,
      history,
      backlinks: data.notes
        .filter((n) => n.id !== id && n.trashedAt === null && linkedNoteIds(n.content).includes(id))
        .map((n) => ({ id: n.id, title: n.title.trim() || "Untitled" })),
      index: all ? data.notes.map((n) => ({ id: n.id, title: n.title, trashed: n.trashedAt !== null })) : undefined,
    });
  };

  useEffect(() => {
    const offs = [
      onFromWindow("note-window-ready", ({ id }) => {
        if (!open.current.has(id)) open.current.set(id, { seq: 0 });
        push(id, true);
      }),
      onFromWindow("note-window-patch", ({ id, seq, patch }) => {
        const w = open.current.get(id) ?? { seq: 0 };
        w.seq = seq;
        open.current.set(id, w);
        latest.current.updateNote(id, patch);
        if ("content" in patch) latest.current.bumpRev([id]); // the same note may be open here too
      }),
      onFromWindow("note-window-action", ({ id, action }) => latest.current.onAction(id, action)),
      onFromWindow("note-window-closed", ({ id }) => void open.current.delete(id)),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  useEffect(() => {
    for (const id of open.current.keys()) push(id, false);
  }, [ctx.data, ctx.history]);
}
