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
export const STAR_TAG = "★5";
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
  star: boolean;
  sfx: boolean;
}

export const emptyChoice = (): ReviewChoice => ({ genres: [], moods: [], energy: null, star: false, sfx: false });

/** The scheme tags a link already has, as a choice (for going back, or links tagged before). */
export function choiceFromTags(tags: string[]): ReviewChoice {
  const lower = tags.map((t) => t.toLowerCase());
  const pick = (prefix: string, list: readonly string[]) => list.filter((x) => lower.includes(`${prefix}/${x}`));
  return {
    genres: pick("g", GENRES),
    moods: pick("m", MOODS),
    energy: ENERGIES.find((e) => lower.includes(`e/${e}`)) ?? null,
    star: tags.includes(STAR_TAG),
    sfx: lower.includes(SFX_TAG),
  };
}

export function tagsFromChoice(c: ReviewChoice): string[] {
  return [
    ...c.genres.map(genreTag),
    ...c.moods.map(moodTag),
    ...(c.energy ? [energyTag(c.energy)] : []),
    ...(c.star ? [STAR_TAG] : []),
    ...(c.sfx ? [SFX_TAG] : []),
  ];
}

/** Toggles an item in a list, keeping at most `max` (the oldest choice drops off). */
export function toggleLimited(list: string[], item: string, max: number): string[] {
  if (list.includes(item)) return list.filter((x) => x !== item);
  const next = [...list, item];
  return next.length > max ? next.slice(next.length - max) : next;
}
