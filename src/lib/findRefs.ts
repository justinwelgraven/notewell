/**
 * Find references: filters saved links by the review tags.
 * Within a row any choice matches (hip-hop OR trap); across rows all must match (hip-hop AND upbeat).
 * Results: best rated first, then newest. Links marked "not useful" are never shown.
 */
import type { Bookmark } from "./raindrop";
import { choiceFromTags, NOT_USEFUL_TAG, type Row } from "./reviewTags";

export interface RefFilter {
  genres: string[];
  moods: string[];
  formats: string[];
  subjects: string[];
  energy: string | null;
  /** 0 = any; otherwise at least this many stars. */
  minRating: number;
  mix: boolean;
  sfx: boolean;
  sync: boolean;
  /** Words in the title, description, note or site. */
  text: string;
}

export const emptyFilter = (): RefFilter => ({
  genres: [],
  moods: [],
  formats: [],
  subjects: [],
  energy: null,
  minRating: 0,
  mix: false,
  sfx: false,
  sync: false,
  text: "",
});

export const isEmptyFilter = (f: RefFilter) =>
  !f.genres.length && !f.moods.length && !f.formats.length && !f.subjects.length && !f.energy && !f.minRating && !f.mix && !f.sfx && !f.sync && !f.text.trim();

export function matches(b: Bookmark, f: RefFilter): boolean {
  if (b.tags.includes(NOT_USEFUL_TAG)) return false;
  const c = choiceFromTags(b.tags);
  const rows: Row[] = ["genres", "moods", "formats", "subjects"];
  for (const row of rows) if (f[row].length && !f[row].some((o) => c[row].includes(o))) return false;
  if (f.energy && c.energy !== f.energy) return false;
  if (f.minRating && (c.rating ?? 0) < f.minRating) return false;
  if ((f.mix && !c.mix) || (f.sfx && !c.sfx) || (f.sync && !c.sync)) return false;
  const words = f.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const hay = `${b.title} ${b.excerpt} ${b.note} ${b.domain}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) return false;
  }
  return true;
}

export function findReferences(all: Bookmark[], f: RefFilter): Bookmark[] {
  const rating = (b: Bookmark) => choiceFromTags(b.tags).rating ?? 0;
  return all.filter((b) => matches(b, f)).sort((a, b) => rating(b) - rating(a) || b.created.localeCompare(a.created));
}
