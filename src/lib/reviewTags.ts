/**
 * The tag scheme for reviewing saved links (Friday review mode, components/ReviewLinks.tsx).
 * Kept small on purpose: briefs ask for a genre + mood (+ kind, energy), so that's what gets tagged.
 * In Raindrop a brief becomes one search, e.g.  #g/hiphop #m/upbeat #k/commercial #e/high
 *
 * Each row has built-in options plus your own: any Raindrop tag with the row's prefix (g/, m/, k/)
 * shows up as an option, and "+" adds a new one (it becomes a real Raindrop tag when saved, so it's
 * there on every device).
 */
import type { Bookmark } from "./raindrop";

export const GENRES = [
  "hiphop", "trap", "pop", "rock", "indie", "electronic", "house",
  "orchestral", "cinematic-hybrid", "ambient", "funk-soul", "jazz", "folk-acoustic", "world",
] as const;
export const MOODS = ["upbeat", "feelgood", "epic", "emotional", "inspiring", "dark", "tense", "playful", "cool", "calm"] as const;
/** What kind of video: format and/or sector (a car brand's commercial = commercial + automotive). */
export const KINDS = [
  "trailer", "commercial", "movie", "game", "music-video",
  "automotive", "fashion", "design", "sports", "tech", "beauty", "food-drink",
] as const;
export const ENERGIES = ["low", "mid", "high"] as const;

export const MAX_GENRES = 2;
export const MAX_MOODS = 2;
export const MAX_KINDS = 3;

/** The rows that take your own options, with their tag prefix. */
export type Row = "genres" | "moods" | "kinds";
export const ROW_PREFIX: Record<Row, string> = { genres: "g", moods: "m", kinds: "k" };
export const BUILT_IN: Record<Row, readonly string[]> = { genres: GENRES, moods: MOODS, kinds: KINDS };

export const genreTag = (g: string) => `g/${g}`;
export const moodTag = (m: string) => `m/${m}`;
export const kindTag = (k: string) => `k/${k}`;
export const energyTag = (e: string) => `e/${e}`;
/** Rating 1–5 as a tag: ★1 … ★5 (a brief can search #★5). */
export const ratingTag = (n: number) => `★${n}`;
/** Where reviewed links go in Raindrop (collections with exactly these names). */
export const TOP_COLLECTION = "AAA"; // 5 stars
export const READ_COLLECTION = "Read"; // rated 1–4 stars, or has a note
export const SFX_TAG = "s/sfx"; // saved for the sound design
export const MIX_TAG = "s/mix"; // saved for the mix
export const NOT_USEFUL_TAG = "x/not-useful";

/** Tags that belong to this scheme (replaced when saving); anything else on a link is left alone. */
export function isSchemeTag(t: string): boolean {
  return /^(g|m|k|e|s|x)\//i.test(t) || /^★[1-5]$/.test(t);
}

/** Already reviewed: has a genre, or was marked "not useful". */
export function isReviewed(b: Pick<Bookmark, "tags">): boolean {
  return b.tags.some((t) => /^g\//i.test(t) || t.toLowerCase() === NOT_USEFUL_TAG);
}

/** A typed option name as a tag value: lower case, words joined with "-" ("Lo-fi Beats" → "lo-fi-beats"). */
export function normalizeOption(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[gmk]\//, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/** A row's options: built-in first, then your own (from Raindrop tags and ones just added), A–Z. */
export function rowOptions(row: Row, raindropTags: string[], added: string[] = []): string[] {
  const prefix = `${ROW_PREFIX[row]}/`;
  const builtIn = BUILT_IN[row];
  const own = [
    ...raindropTags.filter((t) => t.toLowerCase().startsWith(prefix)).map((t) => t.slice(prefix.length).toLowerCase()),
    ...added,
  ].filter((o) => o && !builtIn.includes(o));
  return [...builtIn, ...[...new Set(own)].sort((a, b) => a.localeCompare(b))];
}

export interface ReviewChoice {
  genres: string[];
  moods: string[];
  kinds: string[];
  energy: string | null;
  /** 1–5 stars, or none. */
  rating: number | null;
  sfx: boolean;
  mix: boolean;
}

export const emptyChoice = (): ReviewChoice => ({ genres: [], moods: [], kinds: [], energy: null, rating: null, sfx: false, mix: false });

/** The scheme tags a link already has, as a choice (for going back, or links tagged before). */
export function choiceFromTags(tags: string[]): ReviewChoice {
  const lower = tags.map((t) => t.toLowerCase());
  const withPrefix = (p: string) => lower.filter((t) => t.startsWith(`${p}/`)).map((t) => t.slice(p.length + 1));
  const r = tags.map((t) => /^★([1-5])$/.exec(t)).find(Boolean);
  return {
    genres: withPrefix("g"),
    moods: withPrefix("m"),
    kinds: withPrefix("k"),
    energy: ENERGIES.find((e) => lower.includes(`e/${e}`)) ?? null,
    rating: r ? Number(r[1]) : null,
    sfx: lower.includes(SFX_TAG),
    mix: lower.includes(MIX_TAG),
  };
}

export function tagsFromChoice(c: ReviewChoice): string[] {
  return [
    ...c.genres.map(genreTag),
    ...c.moods.map(moodTag),
    ...c.kinds.map(kindTag),
    ...(c.energy ? [energyTag(c.energy)] : []),
    ...(c.rating ? [ratingTag(c.rating)] : []),
    ...(c.sfx ? [SFX_TAG] : []),
    ...(c.mix ? [MIX_TAG] : []),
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
