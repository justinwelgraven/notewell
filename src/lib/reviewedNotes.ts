/**
 * Reviewed links live in Notewell: one note per link in the notebook "Reviewed" — the video player (or a
 * link card), the description, and all its tags as Notewell tags; 5 stars = starred. Raindrop.io only
 * saves links: after a review the bookmark moves to its "Reviewed" collection, as a backup.
 * The note is found again by the bookmark's id on its player / link card (`raindropId`).
 */
import type { JSONContent } from "@tiptap/core";
import type { Note, Notebook } from "../types";
import { parseEmbed } from "./embeds";
import { fetchLinkMeta } from "./metadata";
import { withoutNotewellLines, type Bookmark } from "./raindrop";

export const REVIEWED = "Reviewed";

/** The "Reviewed" notebook (name compared case-insensitively), if there is one. */
export function reviewedNotebook(notebooks: Notebook[]): Notebook | undefined {
  return notebooks.find((x) => x.name.trim().toLowerCase() === REVIEWED.toLowerCase());
}

/** Tags that are bookkeeping, not content: not copied into the note. */
const BOOKKEEPING = /^(in-notewell|x\/.*)$/i;

/** The link's own note in Raindrop, without Notewell's lines and without "Review: " in front. */
export function reviewDescription(b: Pick<Bookmark, "note">): string {
  return withoutNotewellLines(b.note)
    .split("\n")
    .map((l) => l.replace(/^\s*Review:\s*/i, ""))
    .join("\n")
    .trim();
}

/** All the link's tags (its own and the review's), for the note. */
export function reviewNoteTags(b: Pick<Bookmark, "tags">, schemeTags: string[], isSchemeTag: (t: string) => boolean): string[] {
  const own = b.tags.filter((t) => !isSchemeTag(t) && !BOOKKEEPING.test(t));
  return [...new Set([...own, ...schemeTags.filter((t) => !BOOKKEEPING.test(t))])];
}

/** The note's body: player (YouTube/Spotify) or link card, then the description, one paragraph per line. */
export function reviewContent(b: Bookmark, description: string): JSONContent {
  const embed = parseEmbed(b.link);
  const media: JSONContent[] = embed
    ? [
        { type: "embed", attrs: { provider: embed.provider, url: b.link, src: embed.src, height: embed.height, thumb: embed.thumb, raindropId: b.id } },
      ]
    : [
        {
          type: "linkPreview",
          attrs: {
            url: b.link,
            title: b.title,
            description: b.excerpt || null,
            image: b.cover,
            siteName: b.domain,
            favicon: null,
            status: "ready",
            raindropId: b.id,
            collection: REVIEWED,
          },
        },
      ];
  const lines = description
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l, i, a) => l || (i > 0 && a[i - 1]));
  const body: JSONContent[] = lines.map((l) => (l ? { type: "paragraph", content: [{ type: "text", text: l }] } : { type: "paragraph" }));
  return { type: "doc", content: [...media, ...(body.length ? body : [{ type: "paragraph" }])] };
}

/** The first player / link card in a note: which saved link it's about. */
export function mediaOf(content: JSONContent | null): { raindropId: number | null; url: string; title: string | null; image: string | null; site: string | null } | null {
  let found: ReturnType<typeof mediaOf> = null;
  const walk = (n: JSONContent) => {
    if (found) return;
    if ((n.type === "embed" || n.type === "linkPreview") && n.attrs?.url) {
      const a = n.attrs;
      found = {
        raindropId: a.raindropId != null ? Number(a.raindropId) : null,
        url: String(a.url),
        title: a.title ?? null,
        image: a.image ?? a.thumb ?? null,
        site: a.siteName ?? null,
      };
      return;
    }
    n.content?.forEach(walk);
  };
  if (content) walk(content);
  return found;
}

/** The review note for a saved link, if there is one (in any notebook, not in the trash). */
export function findReviewNote(notes: Note[], notebookId: string | null, raindropId: number): Note | undefined {
  return notes.find((n) => n.trashedAt === null && n.notebookId === notebookId && mediaOf(n.content)?.raindropId === raindropId);
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * The Reviewed notes as links, for Find references (which filters links by their tags): each note's
 * player / card gives the link, the note gives title, tags and text. `noteFor` maps a link's id back to
 * its note. Notes without a saved-link id get negative ids.
 */
export function reviewedAsLinks(notes: Note[], notebookId: string | null): { links: Bookmark[]; noteFor: Map<number, string> } {
  const links: Bookmark[] = [];
  const noteFor = new Map<number, string>();
  let fake = -1;
  for (const n of notes) {
    if (n.trashedAt !== null || n.notebookId !== notebookId) continue;
    const m = mediaOf(n.content);
    if (!m) continue;
    const id = m.raindropId ?? fake--;
    if (noteFor.has(id)) continue;
    noteFor.set(id, n.id);
    links.push({
      id,
      title: n.title.trim() || m.title || m.url,
      link: m.url,
      excerpt: "",
      cover: m.image ?? n.thumb,
      domain: m.site || hostname(m.url),
      collectionId: -1,
      note: n.text,
      tags: n.tags,
      created: new Date(n.createdAt).toISOString(),
    });
  }
  return { links, noteFor };
}

/**
 * A picture for a link without a cover from Raindrop: Vimeo's own thumbnail (its oEmbed API), otherwise
 * the page's preview image (fetched natively on desktop, via Microlink on the web). Null when there's none.
 */
export async function fetchLinkThumb(url: string): Promise<string | null> {
  if (/vimeo\.com\//i.test(url)) {
    try {
      const r = await fetch(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`);
      if (r.ok) {
        const j = (await r.json()) as { thumbnail_url?: string };
        if (j.thumbnail_url) return j.thumbnail_url;
      }
    } catch {}
  }
  try {
    return (await fetchLinkMeta(url)).image;
  } catch {
    return null;
  }
}

/** The note's content with `image` on its first link card (when that card has no picture yet). */
export function withCardImage(content: JSONContent | null, image: string): JSONContent | null {
  if (!content) return content;
  let done = false;
  const walk = (n: JSONContent): JSONContent => {
    if (done) return n;
    if (n.type === "linkPreview") {
      done = true;
      return n.attrs?.image ? n : { ...n, attrs: { ...n.attrs, image } };
    }
    return n.content ? { ...n, content: n.content.map(walk) } : n;
  };
  return walk(content);
}
