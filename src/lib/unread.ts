/**
 * "Save to Notewell" (iPhone share sheet, bookmark button in Safari / Edge on the computer): the page becomes a note
 * in the notebook "Unread" — the page's title, then a link card (or a player for YouTube / Spotify) that fills in its
 * picture and description when the note is shown (LinkPreview).
 */
import type { JSONContent } from "@tiptap/core";
import type { Note, Notebook } from "../types";
import { parseEmbed } from "./embeds";
import { uid } from "./util";

export const UNREAD = "Unread";

export function unreadNotebook(notebooks: Notebook[]): Notebook | undefined {
  return notebooks.find((nb) => nb.name.trim().toLowerCase() === UNREAD.toLowerCase());
}

/** The same page, however it was shared (without #fragment, trailing slash or "www."). */
export function samePage(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      const x = new URL(u);
      return (x.host.replace(/^www\./, "") + x.pathname.replace(/\/+$/, "") + x.search).toLowerCase();
    } catch {
      return u.trim().toLowerCase();
    }
  };
  return norm(a) === norm(b);
}

/** Card / player URLs in a note's content. */
function urlsIn(content: JSONContent | null | undefined, out: string[] = []): string[] {
  if (!content) return out;
  if ((content.type === "linkPreview" || content.type === "embed") && typeof content.attrs?.url === "string") {
    out.push(content.attrs.url);
  }
  content.content?.forEach((c) => urlsIn(c, out));
  return out;
}

/** A note already saved for this page (not in the trash), anywhere. */
export function findSavedPage(notes: Note[], url: string): Note | undefined {
  return notes.find((n) => n.trashedAt === null && urlsIn(n.content as JSONContent | null).some((u) => samePage(u, url)));
}

export function pageTitle(url: string, title?: string | null): string {
  const t = (title ?? "").trim();
  if (t) return t;
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The note for a shared page. */
export function savedPageNote(url: string, title: string | null | undefined, notebookId: string, now: number): Note {
  const embed = parseEmbed(url);
  const block: JSONContent = embed
    ? { type: "embed", attrs: { provider: embed.provider, url, src: embed.src, height: embed.height, thumb: embed.thumb } }
    : { type: "linkPreview", attrs: { url, title: title?.trim() || null, status: "loading" } };
  return {
    id: uid(),
    title: pageTitle(url, title),
    content: { type: "doc", content: [block, { type: "paragraph" }] },
    text: url,
    thumb: embed?.thumb ?? null,
    notebookId,
    tags: [],
    starred: false,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}
