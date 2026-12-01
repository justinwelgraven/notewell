/**
 * The fixed tag list for reviewing saved links (Friday review mode, components/ReviewLinks.tsx).
 * Kept small on purpose: briefs ask for a genre + mood (+ energy), so that's what gets tagged.
 * In Raindrop a brief becomes one search, e.g.  #g/hiphop #m/upbeat #e/high
 */
import type { Bookmark } from "./raindrop";

export const GENRES = [
  "hiphop", "trap", "pop", "rock", "indie", "electronic", "house",
  "orchestral", "cinematic-hybrid", "ambient", "funk-soul", "jazz", "folk-acoustic", "world",
] as const;
export const MOODS = ["upbeat", "feelgood", "epic", "emotional", "inspiring", "dark", "tense", "playful", "cool", "calm"] as const;
export const ENERGIES = ["low", "mid", "high"] as const;

export const MAX_GENRES = 2;
export const MAX_MOODS = 2;

export const genreTag = (g: string) => `g/${g}`;
export const moodTag = (m: string) => `m/${m}`;
export const energyTag = (e: string) => `e/${e}`;
/** Rating 1–5 as a tag: ★1 … ★5 (a brief can search #★5). */
export const ratingTag = (n: number) => `★${n}`;
/** Where reviewed links go in Raindrop (collections with exactly these names). */
export const TOP_COLLECTION = "AAA"; // 5 stars
export const READ_COLLECTION = "Read"; // rated 1–4 stars, or has a note
export const SFX_TAG = "s/sfx";
export const NOT_USEFUL_TAG = "x/not-useful";

/** Tags that belong to this scheme (replaced when saving); anything else on a link is left alone. */
export function isSchemeTag(t: string): boolean {
  return /^(g|m|e|s|x)\//i.test(t) || /^★[1-5]$/.test(t);
}

/** Already reviewed: has a genre, or was marked "not useful". */
export function isReviewed(b: Pick<Bookmark, "tags">): boolean {
  return b.tags.some((t) => /^g\//i.test(t) || t.toLowerCase() === NOT_USEFUL_TAG);
}

export interface ReviewChoice {
  genres: string[];
  moods: string[];
  energy: string | null;
  /** 1–5 stars, or none. */
  rating: number | null;
  sfx: boolean;
}

export const emptyChoice = (): ReviewChoice => ({ genres: [], moods: [], energy: null, rating: null, sfx: false });

/** The scheme tags a link already has, as a choice (for going back, or links tagged before). */
export function choiceFromTags(tags: string[]): ReviewChoice {
  const lower = tags.map((t) => t.toLowerCase());
  const pick = (prefix: string, list: readonly string[]) => list.filter((x) => lower.includes(`${prefix}/${x}`));
  return {
    genres: pick("g", GENRES),
    moods: pick("m", MOODS),
    energy: ENERGIES.find((e) => lower.includes(`e/${e}`)) ?? null,
    rating: (() => {
      const r = tags.map((t) => /^★([1-5])$/.exec(t)).find(Boolean);
      return r ? Number(r[1]) : null;
    })(),
    sfx: lower.includes(SFX_TAG),
  };
}

export function tagsFromChoice(c: ReviewChoice): string[] {
  return [
    ...c.genres.map(genreTag),
    ...c.moods.map(moodTag),
    ...(c.energy ? [energyTag(c.energy)] : []),
    ...(c.rating ? [ratingTag(c.rating)] : []),
    ...(c.sfx ? [SFX_TAG] : []),
  ];
}

/** Toggles an item in a list, keeping at most `max` (the oldest choice drops off). */
export function toggleLimited(list: string[], item: string, max: number): string[] {
  if (list.includes(item)) return list.filter((x) => x !== item);
  const next = [...list, item];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Which Raindrop collection a reviewed link moves to: 5 stars → AAA (wins, a link can only be in one
 * collection); otherwise any rating (1–4 stars) or a note → Read; otherwise it stays where it is.
 */
export function targetCollection(rating: number | null, hasNote: boolean): string | null {
  if (rating === 5) return TOP_COLLECTION;
  if (rating || hasNote) return READ_COLLECTION;
  return null;
}
