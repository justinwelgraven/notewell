import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Note } from "../types";
import { setCurrentNoteForLinks, setNoteLinkSource } from "../editor/NoteLink";
import { fromIso } from "../lib/dates";
import { localImage, setRemoteImageLoader } from "../lib/images";
import { onFromMain, sendToMain, type NoteAction, type NoteState } from "../lib/noteWindow";
import { closeThisWindow, isTauri, onWindowClose } from "../lib/storage";
import { docText, findThumb } from "../lib/util";
import EditorPane from "./EditorPane";
import { Icon } from "./Icon";
import { ConfirmDialog } from "./Menu";
const HistoryDialog = lazy(() => import("./HistoryDialog"));
const ReminderDialog = lazy(() => import("./ReminderDialog"));

/** One note in a window of its own. It never saves anything itself: see lib/noteWindow.ts. */
export default function NoteWindow({ id }: { id: string }) {
  const [state, setState] = useState<NoteState | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [rev, setRev] = useState(0);
  const [saving, setSaving] = useState(false);
  const [noAnswer, setNoAnswer] = useState(false);
  const [dialog, setDialog] = useState<"reminder" | "history" | "delete" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const seq = useRef(0);
  const current = useRef<Note | null>(null);
  current.current = note;
  /** The text this window shows, to tell a change from elsewhere from its own coming back. */
  const content = useRef("");

  const act = (action: NoteAction) => void sendToMain("note-window-action", { id, action });
  const change = (patch: Partial<Note>) => {
    if (!current.current) return;
    const full = { updatedAt: Date.now(), ...patch };
    if ("content" in patch) content.current = JSON.stringify(patch.content);
    current.current = { ...current.current, ...full };
    setNote(current.current);
    setSaving(true);
    void sendToMain("note-window-patch", { id, seq: ++seq.current, patch: full });
  };

  useEffect(() => {
    const off = onFromMain(id, (s) => {
      if (s.index) setNoteLinkSource(() => s.index!);
      setNoAnswer(false);
      if (s.seq < seq.current) return; // older than what's typed here: the answer to that is on its way
      setSaving(false);
      setState(s);
      const text = JSON.stringify(s.note?.content);
      if (text !== content.current) {
        content.current = text;
        setRev((r) => r + 1);
      }
      setNote(s.note);
      if (!s.note) void closeThisWindow();
    });
    setCurrentNoteForLinks(id);
    // Main counts from here: a window that was reloaded starts at 0 again.
    const ready = () => void sendToMain("note-window-ready", { id });
    setTimeout(ready, 0);
    // Not an answer yet (still starting)? Ask again; and refresh the "[[" titles when coming back to this window.
    const retry = setInterval(() => (current.current ? clearInterval(retry) : (setNoAnswer(true), ready())), 2000);
    window.addEventListener("focus", ready);
    // A picture that isn't on this computer yet: the main window downloads it.
    setRemoteImageLoader(async (pic) => {
      act({ kind: "picture", id: pic });
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const data = await localImage(pic);
        if (data) return data;
      }
      throw new Error("not-synced");
    });
    const close = onWindowClose(async () => {
      window.dispatchEvent(new Event("notewell:flush-editor"));
      await sendToMain("note-window-closed", { id });
    });
    return () => {
      off();
      clearInterval(retry);
      window.removeEventListener("focus", ready);
      setRemoteImageLoader(null);
      close.then((f) => f());
    };
  }, [id]);

  useEffect(() => {
    const onOpen = (e: Event) => act({ kind: "open", id: (e as CustomEvent<string>).detail });
    const onRemind = (e: Event) => {
      const d = fromIso((e as CustomEvent<string>).detail);
      if (!d) return;
      d.setHours(9, 0, 0, 0);
      act({ kind: "remind", at: d.getTime() });
      setToast("Reminder set");
    };
    const onToast = (e: Event) => setToast(String((e as CustomEvent).detail));
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "w") {
        e.preventDefault();
        window.dispatchEvent(new Event("notewell:flush-editor"));
        void sendToMain("note-window-closed", { id }).then(closeThisWindow);
      }
    };
    window.addEventListener("notewell:open-note", onOpen);
    window.addEventListener("notewell:open-note-side", onOpen);
    window.addEventListener("notewell:remind-on", onRemind);
    window.addEventListener("notewell:toast", onToast);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("notewell:open-note", onOpen);
      window.removeEventListener("notewell:open-note-side", onOpen);
      window.removeEventListener("notewell:remind-on", onRemind);
      window.removeEventListener("notewell:toast", onToast);
      window.removeEventListener("keydown", onKey);
    };
  }, [id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const title = note?.title.trim() || "Untitled";
  useEffect(() => {
    if (!note) return;
    document.title = title;
    if (isTauri) void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title)).catch(() => {});
  }, [title, !!note]);

  if (!note || !state) return <div className="app-loading">{noAnswer ? "Waiting for Notewell… Is its main window open?" : "Loading…"}</div>;
  return (
    <div className="app is-note-window">
      <EditorPane
        rev={rev}
        note={note}
        notebooks={state.notebooks}
        allTags={state.allTags}
        backlinks={state.backlinks}
        onOpenNote={(to) => act({ kind: "open", id: to })}
        onChange={change}
        onToggleStar={() => act({ kind: "star" })}
        onTogglePin={() => act({ kind: "pin" })}
        onReminder={() => setDialog("reminder")}
        onHistory={state.history ? () => setDialog("history") : undefined}
        onTrash={() => act({ kind: "trash" })}
        onRestore={() => act({ kind: "restore" })}
        onDeleteForever={() => setDialog("delete")}
        onDuplicate={() => { act({ kind: "duplicate" }); setToast("Copy made"); }}
        onSaveAsTemplate={() => { act({ kind: "template" }); setToast("Saved as a template"); }}
        onOpenTag={(tag) => act({ kind: "tag", tag })}
        focusMode={false}
        saveState={saving ? "saving" : "saved"}
      />
      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          <button className="toast-close" title="Dismiss" onClick={() => setToast(null)}><Icon name="x" size={14} /></button>
        </div>
      )}
      <Suspense fallback={null}>
        {dialog === "reminder" && (
          <ReminderDialog
            title={note.title}
            current={note.remindAt ?? null}
            onCancel={() => setDialog(null)}
            onSet={(at) => { act({ kind: "remind", at }); setDialog(null); }}
          />
        )}
        {dialog === "history" && (
          <HistoryDialog
            noteId={id}
            onClose={() => setDialog(null)}
            onRestore={(v) => {
              change({ title: v.title, content: v.content, text: docText(v.content), thumb: findThumb(v.content), tags: v.tags });
              setRev((r) => r + 1);
              setDialog(null);
              setToast("Earlier version restored");
            }}
          />
        )}
      </Suspense>
      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete note permanently?"
          message="This note will be deleted forever. This can't be undone."
          confirmText="Delete permanently"
          onCancel={() => setDialog(null)}
          onConfirm={() => act({ kind: "delete" })}
        />
      )}
    </div>
  );
}
