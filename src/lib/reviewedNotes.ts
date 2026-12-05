/**
 * Reviewed links live in Notewell: one note per link in the notebook "Reviewed" — the video player (or a
 * link card), the description, and all its tags as Notewell tags; 5 stars = starred. Raindrop.io only
 * saves links: after a review the bookmark moves to its "Reviewed" collection, as a backup.
 * The note is found again by the bookmark's id on its player / link card (`raindropId`).
 */
import type { JSONContent } from "@tiptap/core";
import type { Note } from "../types";
import { parseEmbed } from "./embeds";
import { withoutNotewellLines, type Bookmark } from "./raindrop";

export const REVIEWED = "Reviewed";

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
