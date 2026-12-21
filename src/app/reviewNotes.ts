/**
 * Saved links as notes: reviewed links ("Reviewed" notebook) and "Create note" in Find references.
 */
import type { AppData, Note, View } from "../types";
import { docText, findThumb, uid } from "../lib/util";
import { collectionNames, markInNotewell, type Bookmark } from "../lib/raindrop";
import { fetchLinkThumb, findReviewNote, REVIEWED, reviewContent, reviewedNotebook, reviewNoteTags, withCardImage } from "../lib/reviewedNotes";
import { parseEmbed } from "../lib/embeds";
import { isSchemeTag } from "../lib/reviewTags";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Toast } from "./types";

interface Ctx {
  dataRef: RefObject<AppData | null>;
  setData: Dispatch<SetStateAction<AppData | null>>;
  data: AppData | null;
  bumpRev: (ids: string[]) => void;
  updateNote: (id: string, patch: Partial<Note>) => void;
  setView: (v: View) => void;
  setSearch: (s: string) => void;
  setSelectedId: (id: string | null) => void;
  setMobilePane: (pane: "list" | "editor") => void;
  setFindOpen: (open: boolean) => void;
  setToast: (t: Toast | null) => void;
}

export function reviewNoteActions(ctx: Ctx) {
  const { dataRef, setData, data, bumpRev, updateNote, setView, setSearch, setSelectedId, setMobilePane, setFindOpen, setToast } = ctx;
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
  return { saveReviewNotes, createReferencesNote };
}
