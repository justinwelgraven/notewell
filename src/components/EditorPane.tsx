import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import { getText, getTextSerializersFromSchema } from "@tiptap/core";
import { DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import type { Note, Notebook } from "../types";
import { editorExtensions, noteBodyAttributes } from "../editor/extensions";
import { nativeSpellcheck } from "../editor/NativeSpell";
import { insertUrlBlock } from "../editor/SmartPaste";
import { isUrl } from "../lib/embeds";
import { findThumb, fullDate, relativeDate, shortAgo } from "../lib/util";
import { openExternal } from "../lib/storage";
import { sliceToText } from "../editor/clipboardText";
import { focusBodyStart } from "../editor/focus";
import { getPrefs, setPrefs, usePrefs } from "../lib/prefs";
import OutlinePanel from "./OutlinePanel";
import SearchMatchBar from "./SearchMatchBar";
import { parseSearch } from "../lib/search";
import { completedHashtags, mergeTags } from "../editor/Hashtags";
import Toolbar from "./Toolbar";
import { TextSizeMenu } from "./MarginControl";
import KeyboardBar from "./KeyboardBar";
import { useEdgeSwipe } from "../lib/gestures";
import { imageFiles } from "../lib/images";
import { insertImages } from "../editor/NoteImage";
import { audioFiles, insertAudio } from "../editor/NoteAudio";
import { attachmentFiles, insertFiles } from "../editor/NoteFile";
import { insertTable } from "../editor/TableTools";
import { insertToggle } from "../editor/Toggle";
import { setSearchHighlight } from "../editor/SearchHighlight";
import { kbd } from "../lib/keys";
import WordCount from "../editor/WordCount";
import { copyNoteText, emailNote, noteText as noteTextForShare, saveNotePage, shareNoteText, shareSheetAvailable } from "../lib/share";
import { hapticNative, pushNative, shareNative } from "../lib/nativeShell";
import { isTauri } from "../lib/storage";
import { QUIET } from "../editor/quiet";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("notewell:toast", { detail: text }));
import { Icon } from "./Icon";
import { Dropdown, MenuItem, PromptDialog } from "./Menu";

interface Props {
  note: Note;
  notebooks: Notebook[];
  allTags: string[];
  onChange: (patch: Partial<Note>) => void;
  onTrash: () => void;
  onRestore: () => void;
  onDeleteForever: () => void;
  onDuplicate: () => void;
  onSaveAsTemplate: () => void;
  focusMode: boolean;
  /** Not in a window of its own (NoteWindow). */
  onToggleFocus?: () => void;
  saveState: "saved" | "saving" | "error";
  onOpenTag: (tag: string) => void;
  /** Phone: back to the note list. */
  onBack?: () => void;
  /** Bumped when the note was changed outside this editor; the editor then shows the new version. */
  rev: number;
  /** Current search words, highlighted in the note. */
  search?: string;
  onTogglePin: () => void;
  /** Set / change / remove the reminder. */
  onReminder: () => void;
  onToggleStar: () => void;
  /** Dropbox connected: earlier versions can be restored. */
  onHistory?: () => void;
  /** Notes that link to this one ([[…]]). */
  backlinks: { id: string; title: string }[];
  onOpenNote: (id: string) => void;
  /** Set when this is the second note shown side by side (desktop): closes it. */
  onCloseSide?: () => void;
  /** Touch layouts (phone, unfolded): "new note" button in the bottom bar. */
  onNewNote?: () => void;
  /** Touch layouts (phone, unfolded): Apple-style note screen (meta line, bottom bar, toolbar behind "Aa"). */
  touchUi?: boolean;
}

/** Desktop: where each note was scrolled to, so switching tabs comes back to the same place (this session). */
const scrolledTo = new Map<string, number>();

export default function EditorPane(p: Props) {
  const { note } = p;
  const trashed = note.trashedAt !== null;
  const onChangeRef = useRef(p.onChange);
  onChangeRef.current = p.onChange;
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [dialog, setDialog] = useState<null | "link" | "url">(null);
  // Phone: swipe in from the left edge to go back to the list.
  const paneRef = useRef<HTMLElement>(null);
  useEdgeSwipe(paneRef, () => p.onBack?.(), !!p.onBack && !dialog, true);
  useEffect(() => {
    const top = scrolledTo.get(note.id);
    const el = paneRef.current?.querySelector(".ep-scroll");
    if (!top || !el || p.touchUi || parseSearch(p.search ?? "").words.length) return;
    // Once the text is laid out (and again after cards / pictures had a moment), unless you scrolled already.
    const go = () => (el.scrollTop = top);
    const a = requestAnimationFrame(go);
    const b = setTimeout(() => el.scrollTop < top && el.scrollTop >= el.scrollHeight - el.clientHeight - 200 && go(), 150);
    return () => {
      cancelAnimationFrame(a);
      clearTimeout(b);
    };
  }, []);
  const tagsRef = useRef(note.tags);
  tagsRef.current = note.tags;
  const tagInputRef = useRef<HTMLInputElement>(null);

  /** Adds finished #hashtags to the note's tags. */
  const tagsFromHashtags = (ed: { state: { doc: any; selection: { empty: boolean; from: number } } }, atBlur = false) => {
    const cursor = atBlur || !ed.state.selection.empty ? -1 : ed.state.selection.from;
    return mergeTags(tagsRef.current, completedHashtags(ed.state.doc, cursor));
  };

  const editor = useEditor({
    extensions: editorExtensions,
    content: note.content ?? "",
    editable: !trashed,
    editorProps: {
      attributes: noteBodyAttributes,
      clipboardTextSerializer: (slice) => sliceToText(slice, getPrefs().waCopy),
      handleDOMEvents: {
        // After Ctrl/⌘+A, copy and cut include the title (in bold) — see copyWithTitle.
        copy: (view, e) => copyWithTitle(view, e, false),
        cut: (view, e) => copyWithTitle(view, e, true),
        blur: () => {
          setAllSelected(false);
          return false;
        },
      },
      handleKeyDown: (_view, e) => {
        // Ctrl/⌘+A: select the whole note, title included.
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
          e.preventDefault();
          selectWholeNote();
          return true;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
          e.preventDefault();
          setDialog("link");
          return true;
        }
        // Esc hands focus back to the note list (then arrows / Delete work there).
        if (e.key === "Escape" && !document.querySelector(".dropdown-panel, .modal")) {
          window.dispatchEvent(new Event("notewell:focus-list"));
          return true;
        }
        return false;
      },
    },
    // Typing: the note's data (body, list text, thumbnail, #tags) is worked out at most every 250 ms
    // instead of on every keystroke — that keeps typing smooth on iPhone with long notes.
    onUpdate: ({ editor, transaction }) => {
      // Keep the latest document (immutable, so this is free); it's still readable after the editor closes.
      // Only quiet changes since the last save (text read from a picture, …) don't move the note to the top.
      const quiet = !!transaction.getMeta(QUIET) && (dirty.current?.quiet ?? true);
      dirty.current = { doc: editor.state.doc, selection: editor.state.selection, quiet };
      window.clearTimeout(flushTimer.current);
      flushTimer.current = window.setTimeout(flush, 250);
    },
    // A hashtag typed at the very end, then clicking away, still becomes a tag.
    onBlur: ({ editor }) => {
      flush();
      const tags = tagsFromHashtags(editor, true);
      if (tags) onChangeRef.current({ tags });
    },
  });

  // ---- Select all (Ctrl/⌘+A) includes the title ----
  // The title is its own field, so it can't be part of the text selection itself: it's shown as
  // selected, and copy / cut put "title + text" on the clipboard, with the title in bold
  // (*Title* for WhatsApp-style copying, <strong> for apps that paste formatted text).
  const [allSelected, setAllSelected] = useState(false);
  const allSelectedRef = useRef(false);
  allSelectedRef.current = allSelected;
  function selectWholeNote() {
    const ed = editorInstance.current;
    if (!ed) return;
    ed.chain().focus().selectAll().run();
    setAllSelected(true);
  }
  function copyWithTitle(view: EditorView, e: ClipboardEvent, cut: boolean): boolean {
    const { from, to } = view.state.selection;
    const whole = from <= 1 && to >= view.state.doc.content.size - 1;
    if (!allSelectedRef.current || !whole || !e.clipboardData) return false;
    const title = (titleRef.current?.value ?? "").trim();
    const wa = getPrefs().waCopy;
    const bodyText = sliceToText(view.state.doc.slice(0, view.state.doc.content.size), wa);
    const box = document.createElement("div");
    box.appendChild(DOMSerializer.fromSchema(view.state.schema).serializeFragment(view.state.doc.content));
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    e.preventDefault();
    e.clipboardData.setData("text/plain", title ? `${wa ? `*${title}*` : title}\n\n${bodyText}` : bodyText);
    e.clipboardData.setData("text/html", (title ? `<p><strong>${esc(title)}</strong></p>` : "") + box.innerHTML);
    if (cut && view.editable) view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
    return true;
  }
  const editorInstance = useRef<ReturnType<typeof useEditor>>(null);
  editorInstance.current = editor;
  // Any other selection (click, arrow keys, typing) ends "whole note selected".
  useEffect(() => {
    if (!editor) return;
    const check = () => {
      const { from, to } = editor.state.selection;
      if (allSelectedRef.current && !(from <= 1 && to >= editor.state.doc.content.size - 1)) setAllSelected(false);
    };
    editor.on("selectionUpdate", check);
    editor.on("update", check);
    return () => {
      editor.off("selectionUpdate", check);
      editor.off("update", check);
    };
  }, [editor]);

  const dirty = useRef<{ doc: PMNode; selection: { empty: boolean; from: number }; quiet: boolean } | null>(null);
  const updatedAtRef = useRef(note.updatedAt);
  updatedAtRef.current = note.updatedAt;
  const flushTimer = useRef<number | undefined>(undefined);
  function flush() {
    window.clearTimeout(flushTimer.current);
    const pending = dirty.current;
    if (!pending) return;
    dirty.current = null;
    const { doc } = pending;
    const json = doc.toJSON();
    const tags = tagsFromHashtags({ state: pending });
    onChangeRef.current({
      content: json,
      text: getText(doc, { blockSeparator: "\n", textSerializers: getTextSerializersFromSchema(doc.type.schema) }),
      thumb: findThumb(json),
      ...(tags ? { tags } : {}),
      ...(pending.quiet ? { updatedAt: updatedAtRef.current + 1 } : {}),
    });
  }
  // Never lose the last keystrokes: save when switching notes, hiding the app or closing.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    window.addEventListener("notewell:flush-editor", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("notewell:flush-editor", flush);
      flush();
    };
  }, []);

  // The note was changed elsewhere (another device, quick note window, restored version): show the new
  // version in place, keeping the cursor and the keyboard, instead of reloading the editor.
  const firstRev = useRef(true);
  useEffect(() => {
    if (firstRev.current) {
      firstRev.current = false;
      return;
    }
    if (!editor || editor.isDestroyed) return;
    // Typed something that wasn't handed over yet: keep what's typed here (it uploads over the other
    // version, which stays available in Version history).
    if (dirty.current) return flush();
    const { from, to } = editor.state.selection;
    editor.commands.setContent(note.content ?? "", { emitUpdate: false });
    const max = editor.state.doc.content.size;
    try {
      editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
    } catch {}
  }, [p.rev]);

  // Search words are highlighted in the note; when opening a note from search, jump to the first one.
  const searchedOnce = useRef(false);
  useEffect(() => {
    if (!editor) return;
    setSearchHighlight(editor, p.search ?? "", !searchedOnce.current);
    searchedOnce.current = true;
  }, [editor, p.search]);

  const imageInput = useRef<HTMLInputElement>(null);
  const pickImages = () => imageInput.current?.click();
  const audioInput = useRef<HTMLInputElement>(null);
  const pickAudio = () => audioInput.current?.click();
  const fileInput = useRef<HTMLInputElement>(null);
  const pickFiles = () => fileInput.current?.click();
  // "/" menu (editor/SlashMenu.ts) asks for a picture, audio clip or web link card.
  useEffect(() => {
    const onInsert = (e: Event) => {
      // Side by side: the pane with the cursor answers (the main note when neither has it).
      const focusedSide = document.querySelector(".editor-pane.is-side")?.contains(document.activeElement);
      if (p.onCloseSide ? !focusedSide : focusedSide) return;
      const kind = (e as CustomEvent<string>).detail;
      if (kind === "image") pickImages();
      else if (kind === "audio") pickAudio();
      else if (kind === "file") pickFiles();
      else if (kind === "url") setDialog("url");
    };
    window.addEventListener("notewell:insert", onInsert);
    return () => window.removeEventListener("notewell:insert", onInsert);
  });

  // Fill in the snippet for notes that have never been edited (e.g. the welcome note).
  useEffect(() => {
    if (editor && !note.text && !editor.isEmpty) {
      onChangeRef.current({ text: editor.getText({ blockSeparator: "\n" }), updatedAt: note.updatedAt });
    }
  }, [editor]);

  // New, empty notes start with the cursor in the title.
  useEffect(() => {
    if (!trashed && !note.title && editor?.isEmpty) titleRef.current?.focus();
  }, []);

  // Grow the title box with its content — and fit it again when its width changes: a note opened from a widget is
  // first laid out while the iPhone app's note area is still 1 pt wide, which made the empty title very tall.
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [note.title]);
  useEffect(() => {
    const el = titleRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Enter in the note list focuses the editor; Ctrl+Shift+T focuses the tag field.
  useEffect(() => {
    if (p.onCloseSide) return;
    const toEditor = () => {
      if (!note.title && titleRef.current) titleRef.current.focus();
      else editor?.commands.focus("end");
    };
    const toTags = () => tagInputRef.current?.focus();
    window.addEventListener("notewell:focus-editor", toEditor);
    window.addEventListener("notewell:focus-tags", toTags);
    return () => {
      window.removeEventListener("notewell:focus-editor", toEditor);
      window.removeEventListener("notewell:focus-tags", toTags);
    };
  }, [editor, note.title]);

  const handleBodyClick = (e: React.MouseEvent) => {
    const tagEl = (e.target as HTMLElement).closest(".note-body .hashtag") as HTMLElement | null;
    if (tagEl && (e.ctrlKey || e.metaKey || trashed)) {
      e.preventDefault();
      const tag = tagEl.dataset.tag ?? "";
      const existing = note.tags.find((t) => t.toLowerCase() === tag.toLowerCase());
      p.onOpenTag(existing ?? tag);
      return;
    }
    const a = (e.target as HTMLElement).closest(".note-body a[href]") as HTMLAnchorElement | null;
    const touchTap = a && window.matchMedia("(hover: none)").matches && editor?.state.selection.empty;
    if (a && (e.ctrlKey || e.metaKey || trashed || touchTap)) {
      e.preventDefault();
      // Touch: a tap on a link opens it instead of placing the cursor (no keyboard popping up).
      if (touchTap) editor?.commands.blur();
      openExternal(a.href);
      return;
    }
  };

  /**
   * A click anywhere on the note page puts the cursor in the text, like Evernote: in the margins it
   * goes to the nearest spot on that line, below the text to the end. (Before, only clicks right on
   * the text worked — clicking beside it gave no cursor, so it took several tries.)
   */
  const handlePageMouseDown = (e: React.MouseEvent) => {
    if (!editor || trashed || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest(".ProseMirror, .ep-title, button, a, input, textarea, .backlinks, .node-actions")) return;
    const rect = editor.view.dom.getBoundingClientRect();
    e.preventDefault();
    // Beside the title: into the title.
    const title = titleRef.current?.getBoundingClientRect();
    if (title && e.clientY >= title.top && e.clientY <= title.bottom && titleRef.current) {
      titleRef.current.focus();
      const end = titleRef.current.value.length;
      titleRef.current.setSelectionRange(end, end);
      return;
    }
    // Focus right away (the editor's own focus command waits a frame, which could lose the click).
    const place = (pos: number) => {
      editor.view.focus();
      editor.commands.setTextSelection(pos);
    };
    const end = () => {
      editor.view.focus();
      editor.commands.focus("end");
    };
    if (e.clientY > rect.bottom) return end();
    const left = Math.min(Math.max(e.clientX, rect.left + 2), rect.right - 2);
    const top = Math.min(Math.max(e.clientY, rect.top + 2), rect.bottom - 2);
    const at = editor.view.posAtCoords({ left, top });
    if (at) place(at.pos);
    else end();
  };

  const currentLink = editor?.getAttributes("link").href as string | undefined;
  const notebook = p.notebooks.find((n) => n.id === note.notebookId);

  const { showOutline } = usePrefs();
  const [armedTag, setArmedTag] = useState<string | null>(null);
  // Touch layouts (Apple-style, 2026-12-08): formatting toolbar, tag row and attach menu open from the bottom bar.
  const touch = !!p.touchUi && !p.onCloseSide;
  // A narrow desktop window gets the list + note layout too, but keeps the desktop tags bar (mouse, not finger).
  const coarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const [fmtOpen, setFmtOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  // iPhone app: taps on the native toolbars (src/lib/nativeShell.ts → App → here).
  useEffect(() => {
    if (p.onCloseSide || !editor) return;
    const onCmd = (e: Event) => {
      const a = (e as CustomEvent<{ type: string }>).detail;
      if (a.type === "fmt") runFormat(editor, (a as { kind?: string }).kind ?? "");
      else if (a.type === "files") {
        try {
          void insertPicked(editor, JSON.parse((a as { json?: string }).json ?? "[]") as PickedFile[]);
        } catch {}
      }
      else if (a.type === "attachLink") setDialog("url");
      else if (a.type === "setTags") {
        const text = (a as { text?: string }).text ?? "";
        p.onChange({ tags: text ? text.split("\n") : [] });
      }
      else if (a.type === "checklist") editor.chain().focus().toggleTaskList().run();
      else if (a.type === "textStyle") setFmtOpen((o) => !o);
      else if (a.type === "attach") setAttachOpen(true);
      else if (a.type === "tags") {
        setTagsOpen(true);
        requestAnimationFrame(() => tagInputRef.current?.focus());
      } else if (a.type === "share") {
        flush();
        void shareNative(note.title.trim() || "Note", noteTextForShare(editor, note.title)).catch(() =>
          copyNoteText(editor, note.title).then(() => toast("Note copied as text")),
        );
      }
    };
    window.addEventListener("notewell:native-cmd", onCmd);
    return () => window.removeEventListener("notewell:native-cmd", onCmd);
  });
  // iPhone app: the native keyboard bar shows checkmarks / enabled undo from where the cursor is.
  useEffect(() => {
    if (p.onCloseSide || !editor || !document.documentElement.classList.contains("native-shell")) return;
    let frame = 0;
    const send = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => pushNative({ format: formatState(editor) }));
    };
    send();
    editor.on("transaction", send);
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", send);
    };
  }, [editor, p.onCloseSide]);
  // Touch: a quick tap on a link opens it straight away — the touch is consumed, so the editor doesn't take
  // the focus first (which flashed the keyboard). A long press still gives the system's link menu.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    let start: { x: number; y: number; t: number; href: string } | null = null;
    const onStart = (e: TouchEvent) => {
      const a = (e.target as Element).closest?.(".note-body a[href]") as HTMLAnchorElement | null;
      const t = e.touches[0];
      start = a && e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now(), href: a.href } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const s0 = start;
      start = null;
      const t = e.changedTouches[0];
      if (!s0 || !t || Date.now() - s0.t > 450 || Math.hypot(t.clientX - s0.x, t.clientY - s0.y) > 10) return;
      e.preventDefault();
      void openExternal(s0.href);
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchend", onEnd, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchend", onEnd);
    };
  }, []);
  // iPhone app: a light tap when a checklist item is ticked.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const onChange = (e: Event) => {
      if ((e.target as HTMLInputElement).type === "checkbox") hapticNative("light");
    };
    el.addEventListener("change", onChange);
    return () => el.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!attachOpen) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.(".ep-attach, .ep-bb-btn")) setAttachOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [attachOpen]);
  const [tagDraft, setTagDraft] = useState("");
  const addTag = (raw: string) => {
    const t = raw.trim().replace(/,$/, "").trim();
    if (!t || note.tags.includes(t)) return setTagDraft("");
    p.onChange({ tags: [...note.tags, t] });
    setTagDraft("");
  };

  const notebookPicker = (cls: string) => (
    <Dropdown
      trigger={
        <>
          <Icon name="notebook" size={15} />
          <span>{notebook?.name ?? "Notebook"}</span>
          <Icon name="chevronDown" size={12} />
        </>
      }
      triggerClassName={cls}
      title="Move to notebook"
      disabled={trashed}
    >
      {(close) => (
        <>
          <div className="menu-heading">Move to</div>
          {p.notebooks.map((nb) => (
            <MenuItem
              key={nb.id}
              active={nb.id === note.notebookId}
              onSelect={() => { close(); p.onChange({ notebookId: nb.id }); }}
            >
              {nb.name}
            </MenuItem>
          ))}
        </>
      )}
    </Dropdown>
  );

  // Files dragged in from the computer: dropped on the text they land where they're dropped (SmartPaste.handleDrop);
  // dropped anywhere else on the note (title, margins, empty space below) they go at the end.
  const [fileOver, setFileOver] = useState(false);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const onPaneDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e) || !editor?.isEditable) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!fileOver) setFileOver(true);
  };
  const onPaneDragLeave = (e: React.DragEvent) => {
    if (!paneRef.current?.contains(e.relatedTarget as Node | null)) setFileOver(false);
  };
  const onPaneDrop = (e: React.DragEvent) => {
    setFileOver(false);
    if (!hasFiles(e) || !editor?.isEditable || e.defaultPrevented) return;
    e.preventDefault();
    const list = e.dataTransfer.files;
    const end = editor.state.doc.content.size;
    const pics = imageFiles(list);
    const clips = audioFiles(list);
    const docs = attachmentFiles(list);
    if (pics.length) void insertImages(editor, pics, end);
    if (clips.length) void insertAudio(editor, clips, end);
    if (docs.length) void insertFiles(editor, docs, end);
  };

  return (
    <section
      className={`editor-pane${p.onCloseSide ? " is-side" : ""}${fileOver ? " is-file-over" : ""}`}
      ref={paneRef}
      onDragOver={onPaneDragOver}
      onDragLeave={onPaneDragLeave}
      onDrop={onPaneDrop}
    >
      <div className="ep-topbar">
        <div className="ep-topbar-left">
          {p.onCloseSide ? (
            <button className="ep-icon-btn" title="Close this note" onClick={p.onCloseSide}>
              <Icon name="x" size={16} />
            </button>
          ) : p.onBack ? (
            <button className="ep-back" onClick={p.onBack} aria-label="Back to notes">
              <Icon name="chevronLeft" size={22} />
              <span>Notes</span>
            </button>
          ) : null}
          {!touch && notebookPicker("ep-notebook")}
        </div>
        <div className="ep-topbar-right">
          <span className={`ep-save ep-save-${p.saveState}`}>
            {p.saveState === "saving" ? "Saving…" : p.saveState === "error" ? "Couldn't save" : "All changes saved"}
          </span>
          {!p.onCloseSide && <button
            className={`ep-icon-btn ep-outline-btn${showOutline ? " is-on" : ""}`}
            title={`${showOutline ? "Hide" : "Show"} outline (${kbd("Ctrl+Shift+U")})`}
            onClick={() => setPrefs({ showOutline: !showOutline })}
          >
            <Icon name="outline" size={17} />
          </button>}
          {!trashed && (
            <button
              className={`ep-icon-btn${note.starred ? " is-starred" : ""}`}
              title={note.starred ? "Remove from Shortcuts" : "Add to Shortcuts"}
              onClick={p.onToggleStar}
            >
              <Icon name="star" size={17} filled={note.starred} />
            </button>
          )}
          {touch && editor && !trashed && (
            <button
              className="ep-icon-btn"
              title="Share"
              aria-label="Share"
              onClick={() =>
                shareSheetAvailable()
                  ? void shareNoteText(editor, note.title)
                  : copyNoteText(editor, note.title).then(() => toast("Note copied as text"), () => toast("Couldn't copy"))
              }
            >
              <Icon name="share" size={19} />
            </button>
          )}
          <Dropdown trigger={<Icon name="more" size={18} />} triggerClassName="ep-icon-btn" align="right" title="More actions">
            {(close) =>
              trashed ? (
                <>
                  <MenuItem onSelect={() => { close(); p.onRestore(); }}>Restore note</MenuItem>
                  <MenuItem danger onSelect={() => { close(); p.onDeleteForever(); }}>Delete permanently</MenuItem>
                </>
              ) : (
                <>
                  <MenuItem onSelect={() => { close(); p.onToggleStar(); }}>
                    {note.starred ? "Remove from Shortcuts" : "Add to Shortcuts"}
                  </MenuItem>
                  <MenuItem onSelect={() => { close(); p.onTogglePin(); }}>
                    {note.pinned ? "Unpin from top" : "Pin to top of list"}
                  </MenuItem>
                  <MenuItem onSelect={() => { close(); p.onReminder(); }}>{note.remindAt != null ? "Change reminder…" : "Set reminder…"}</MenuItem>
                  <MenuItem onSelect={() => { close(); p.onDuplicate(); }}>Duplicate</MenuItem>
                  <MenuItem onSelect={() => { close(); flush(); p.onSaveAsTemplate(); }}>Save as template</MenuItem>
                  {editor && (
                    <>
                      <div className="menu-sep" />
                      <div className="menu-heading">Share</div>
                      {shareSheetAvailable() && (
                        <MenuItem onSelect={() => { close(); void shareNoteText(editor, note.title); }}>Share…</MenuItem>
                      )}
                      <MenuItem
                        onSelect={() => {
                          close();
                          copyNoteText(editor, note.title).then(
                            () => toast("Note copied as text"),
                            () => toast("Couldn't copy"),
                          );
                        }}
                      >
                        Copy as text
                      </MenuItem>
                      <MenuItem onSelect={() => { close(); emailNote(editor, note.title); }}>Email…</MenuItem>
                      <MenuItem
                        onSelect={() => {
                          close();
                          flush();
                          saveNotePage(editor, note.title, note.updatedAt).then(
                            () => isTauri && toast("Saved to Downloads as a web page"),
                            () => toast("Couldn't save the page"),
                          );
                        }}
                      >
                        Save as web page
                      </MenuItem>
                    </>
                  )}
                  {p.onHistory && (
                    <MenuItem onSelect={() => { close(); flush(); p.onHistory!(); }}>Version history…</MenuItem>
                  )}
                  {!touch && <TextSizeMenu />}
                  <div className="menu-sep" />
                  <div className="menu-info">
                    Created {fullDate(note.createdAt)}
                    <br />
                    Updated {fullDate(note.updatedAt)}
                  </div>
                  <div className="menu-sep" />
                  <MenuItem danger onSelect={() => { close(); p.onTrash(); }}>Move to Trash</MenuItem>
                </>
              )
            }
          </Dropdown>
          {/* Last in the bar, so it's in the same place with and without the other columns. */}
          {!p.onCloseSide && !p.onBack && p.onToggleFocus && (
            <button className="ep-icon-btn" title={p.focusMode ? "Exit focus mode (F11)" : "Expand note (F11)"} onClick={p.onToggleFocus}>
              <Icon name={p.focusMode ? "collapse" : "expand"} size={16} />
            </button>
          )}
        </div>
      </div>

      {trashed ? (
        <div className="ep-trash-banner">
          <Icon name="trash" size={16} />
          <span>This note is in Trash.</span>
          <button className="btn btn-secondary btn-sm" onClick={p.onRestore}>
            <Icon name="restore" size={14} /> Restore
          </button>
          <button className="btn btn-danger btn-sm" onClick={p.onDeleteForever}>Delete permanently</button>
        </div>
      ) : (
        editor && (!touch || fmtOpen) && <Toolbar editor={editor} onLink={() => setDialog("link")} onInsertUrl={() => setDialog("url")} onInsertImage={pickImages} onInsertAudio={pickAudio} onInsertFile={pickFiles} />
      )}
      <input
        ref={imageInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = imageFiles(e.target.files);
          e.target.value = "";
          if (editor && files.length) void insertImages(editor, files);
        }}
      />
      <input
        ref={audioInput}
        type="file"
        accept="audio/*,.mp3,.wav,.aif,.aiff,.m4a,.aac,.ogg,.flac"
        multiple
        hidden
        onChange={(e) => {
          const files = audioFiles(e.target.files);
          e.target.value = "";
          if (editor && files.length) void insertAudio(editor, files);
        }}
      />
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = attachmentFiles(e.target.files);
          e.target.value = "";
          if (editor && files.length) void insertFiles(editor, files);
        }}
      />

      <div className="ep-main">
        {editor && parseSearch(p.search ?? "").words.length > 0 && <SearchMatchBar editor={editor} />}
      <div
        className="ep-scroll"
        onScroll={touch ? undefined : (e) => scrolledTo.set(note.id, e.currentTarget.scrollTop)}
        onClick={handleBodyClick}
        onMouseDown={handlePageMouseDown}
      >
        <div className="ep-doc">
          <textarea
            ref={titleRef}
            className={`ep-title${allSelected ? " is-all-selected" : ""}`}
            placeholder="Title"
            value={note.title}
            rows={1}
            spellCheck={!nativeSpellcheck} /* Windows: English-only browser check off; titles are short */
            readOnly={trashed}
            onChange={(e) => p.onChange({ title: e.target.value.replace(/\n/g, "") })}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                window.dispatchEvent(new Event("notewell:focus-list"));
                return;
              }
              // Ctrl/⌘+A in the title also selects the whole note (title + text).
              if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
                e.preventDefault();
                selectWholeNote();
                return;
              }
              if (e.key === "Enter" || (e.key === "ArrowDown" && !e.shiftKey)) {
                e.preventDefault();
                focusBodyStart(editor);
              }
            }}
          />
          {touch && (
            <div className="ep-meta">
              {notebookPicker("ep-meta-nb")}
              <span aria-hidden="true">·</span>
              <span title={`Edited ${fullDate(note.updatedAt)}`}>{shortAgo(note.updatedAt)}</span>
              {note.tags.length > 0 && (
                <button className="ep-meta-tags" onClick={() => setTagsOpen((o) => !o)} title="Show tags">
                  {note.tags.slice(0, 2).map((t) => `#${t.split("/").pop()}`).join("  ")}
                  {note.tags.length > 2 && `  +${note.tags.length - 2}`}
                </button>
              )}
            </div>
          )}
          <EditorContent editor={editor} />
          {p.backlinks.length > 0 && (
            <div className="backlinks">
              <span className="backlinks-label">
                <Icon name="link" size={13} /> Linked from
              </span>
              {p.backlinks.map((b) => (
                <button key={b.id} className="note-link" onClick={() => p.onOpenNote(b.id)}>
                  {b.title}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

        {showOutline && !p.onCloseSide && editor && <OutlinePanel editor={editor} />}
      </div>

      {editor && !trashed && <KeyboardBar editor={editor} onInsertImage={pickImages} />}
      <footer className={`ep-footer${touch && coarsePointer && !tagsOpen ? " is-collapsed" : ""}`}>
        <div className="ep-tags">
          <Icon name="tag" size={15} />
          {note.tags.map((t) => (
            <span
              key={t}
              className={`tag-chip${armedTag === t ? " is-armed" : ""}`}
              // Phone: chips are small text; a tap shows its × (tap again to hide).
              onClick={() => setArmedTag((a) => (a === t ? null : t))}
            >
              {t}
              {!trashed && (
                <button
                  title={`Remove tag ${t}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setArmedTag(null);
                    p.onChange({ tags: note.tags.filter((x) => x !== t) });
                  }}
                >
                  <Icon name="x" size={11} />
                </button>
              )}
            </span>
          ))}
          {!trashed && (
            <>
              <input
                ref={tagInputRef}
                className="tag-input"
                placeholder={note.tags.length ? "" : "Add tag"}
                value={tagDraft}
                list="tag-suggestions"
                onChange={(e) => (e.target.value.endsWith(",") ? addTag(e.target.value) : setTagDraft(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addTag(tagDraft);
                  if (e.key === "Backspace" && !tagDraft && note.tags.length) p.onChange({ tags: note.tags.slice(0, -1) });
                }}
                onBlur={() => tagDraft && addTag(tagDraft)}
              />
              <datalist id="tag-suggestions">
                {p.allTags.filter((t) => !note.tags.includes(t)).map((t) => <option key={t} value={t} />)}
              </datalist>
            </>
          )}
        </div>
        {editor && <WordCount editor={editor} />}
        <span className="ep-edited" title={`Edited ${fullDate(note.updatedAt)}`}>
          <span className="ep-edited-long">Edited {relativeDate(note.updatedAt).toLowerCase()}</span>
          <span className="ep-edited-short">{shortAgo(note.updatedAt)}</span>
        </span>
      </footer>
      {touch && editor && !trashed && (
        <div className="ep-bottombar">
          {attachOpen && (
            <div className="ep-attach" role="menu">
              {(
                [
                  ["image", "Picture", pickImages],
                  ["paperclip", "File or PDF", pickFiles],
                  ["audio", "Audio", pickAudio],
                  ["link", "Web link card", () => setDialog("url")],
                ] as [string, string, () => void][]
              ).map(([icon, label, run]) => (
                <button
                  key={label}
                  role="menuitem"
                  onClick={() => {
                    setAttachOpen(false);
                    run();
                  }}
                >
                  <Icon name={icon} size={18} /> {label}
                </button>
              ))}
            </div>
          )}
          <button className="ep-bb-btn" aria-label="Checklist" title="Checklist" onClick={() => editor.chain().focus().toggleTaskList().run()}>
            <Icon name="checklist" size={22} />
          </button>
          <button className={`ep-bb-btn${fmtOpen ? " is-on" : ""}`} aria-label="Text style" title="Text style" onClick={() => setFmtOpen((o) => !o)}>
            <Icon name="textStyle" size={22} />
          </button>
          <button className={`ep-bb-btn${attachOpen ? " is-on" : ""}`} aria-label="Attach" title="Attach" onClick={() => setAttachOpen((o) => !o)}>
            <Icon name="paperclip" size={22} />
          </button>
          <button
            className={`ep-bb-btn${tagsOpen ? " is-on" : ""}`}
            aria-label="Tags"
            title="Tags"
            onClick={() => {
              const open = !tagsOpen;
              setTagsOpen(open);
              if (open) requestAnimationFrame(() => tagInputRef.current?.focus());
            }}
          >
            <Icon name="tag2" size={22} />
          </button>
          {p.onNewNote && (
            <button className="ep-bb-btn" aria-label="New note" title="New note" onClick={p.onNewNote}>
              <Icon name="compose" size={22} />
            </button>
          )}
        </div>
      )}

      {dialog === "link" && editor && (
        <PromptDialog
          title={`${currentLink ? "Edit link" : "Add link"} (${kbd("Ctrl+K")})`}
          label="URL"
          placeholder="https://example.com"
          initial={currentLink ?? ""}
          confirmText="Apply"
          onCancel={() => { setDialog(null); editor.commands.focus(); }}
          onConfirm={(raw) => {
            setDialog(null);
            const href = /^[a-z]+:/i.test(raw) ? raw : `https://${raw}`;
            const { empty } = editor.state.selection;
            if (empty && !editor.isActive("link")) {
              editor.chain().focus().insertContent({ type: "text", text: raw, marks: [{ type: "link", attrs: { href } }] }).run();
            } else {
              editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
            }
          }}
        />
      )}
      {dialog === "url" && editor && (
        <PromptDialog
          title="Insert link preview or player"
          label="Paste a website, YouTube or Spotify link"
          placeholder="https://"
          confirmText="Insert"
          onCancel={() => { setDialog(null); editor.commands.focus(); }}
          onConfirm={(raw) => {
            setDialog(null);
            const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
            if (isUrl(url)) insertUrlBlock(editor, url);
          }}
        />
      )}
    </section>
  );
}

/** Cursor state for the iPhone app's keyboard bar (src/lib/nativeShell.ts NativeFormat). */
function formatState(e: Editor) {
  const h = [1, 2, 3].find((level) => e.isActive("heading", { level })) ?? 0;
  return {
    bold: e.isActive("bold"),
    italic: e.isActive("italic"),
    underline: e.isActive("underline"),
    strike: e.isActive("strike"),
    highlight: e.isActive("highlight"),
    task: e.isActive("taskList"),
    bullet: e.isActive("bulletList"),
    ordered: e.isActive("orderedList"),
    inList: e.isActive("listItem") || e.isActive("taskItem"),
    canUndo: e.can().undo(),
    canRedo: e.can().redo(),
    heading: h,
    color: !!e.getAttributes("textStyle").color,
    editing: e.isFocused,
  };
}

/** A tap on the iPhone app's keyboard bar (same commands as the web keyboard bar, KeyboardBar.tsx). */
function runFormat(editor: Editor, kind: string) {
  const c = () => editor.chain().focus();
  const item = editor.isActive("taskItem") ? "taskItem" : "listItem";
  // "color:#e03b3b" / "highlight:#fff1a8"; nothing after the colon = remove it.
  const [name, value] = kind.split(":");
  if (name === "color") return value ? c().setColor(value).run() : c().unsetColor().run();
  if (name === "highlight" && kind.includes(":")) return value ? c().setHighlight({ color: value }).run() : c().unsetHighlight().run();
  switch (kind) {
    case "divider": return c().setHorizontalRule().run();
    case "table": return void insertTable(editor);
    case "toggle": return void insertToggle(editor);
    case "quote": return c().toggleBlockquote().run();
    // These open their suggestion list, which needs a space (or the line's start) before it.
    case "notelink":
    case "date": {
      const { $from } = editor.state.selection;
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, " ");
      return c().insertContent((/\S$/.test(before) ? " " : "") + (kind === "date" ? "@" : "[[")).run();
    }
    case "bold": return c().toggleBold().run();
    case "italic": return c().toggleItalic().run();
    case "underline": return c().toggleUnderline().run();
    case "strike": return c().toggleStrike().run();
    case "highlight": return c().toggleHighlight({ color: "#fff1a8" }).run();
    case "task": return c().toggleTaskList().run();
    case "bullet": return c().toggleBulletList().run();
    case "ordered": return c().toggleOrderedList().run();
    case "indent": return c().sinkListItem(item).run();
    case "outdent": return c().liftListItem(item).run();
    case "undo": return c().undo().run();
    case "redo": return c().redo().run();
    case "h1": return c().toggleHeading({ level: 1 }).run();
    case "h2": return c().toggleHeading({ level: 2 }).run();
    case "h3": return c().toggleHeading({ level: 3 }).run();
    case "body": return c().setParagraph().run();
  }
}

/** A file from the iPhone app's native pickers (photo library, camera, Files). */
interface PickedFile {
  name: string;
  mime: string;
  /** base64 */
  data: string;
  /** Text already read from it (scanned pages). */
  text?: string;
}

/** Adds picked files like dropped ones: pictures, audio clips, other files as attachments. */
async function insertPicked(editor: Editor, picked: PickedFile[]) {
  const files = picked.map((f) => {
    const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
    return new File([bytes], f.name, { type: f.mime });
  });
  const texts = new Map(files.map((f, i) => [f, picked[i].text]));
  const pictures = files.filter((f) => f.type.startsWith("image/"));
  const audio = files.filter((f) => f.type.startsWith("audio/"));
  const other = files.filter((f) => !f.type.startsWith("image/") && !f.type.startsWith("audio/"));
  if (pictures.length) await insertImages(editor, pictures, undefined, pictures.map((f) => texts.get(f)));
  if (audio.length) await insertAudio(editor, audio);
  if (other.length) await insertFiles(editor, other);
}
