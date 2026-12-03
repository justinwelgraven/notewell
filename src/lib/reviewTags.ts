/**
 * The tag scheme for reviewing saved links (Friday review mode, components/ReviewLinks.tsx).
 * Kept small on purpose: briefs ask for a genre + mood (+ format, subject, energy), so that's what
 * gets tagged. In Raindrop a brief becomes one search, e.g.  #g/hiphop #m/upbeat #k/commercial #t/automotive
 *
 * Each row has built-in options plus your own: any Raindrop tag with the row's prefix (g/, m/, k/, t/)
 * shows up as an option, and "+" adds a new one (it becomes a real Raindrop tag when saved, so it's
 * there on every device). Options are shown A–Z, built-in and your own together.
 */
import type { Bookmark } from "./raindrop";

export const GENRES = [
  "ambient", "cinematic-hybrid", "electronic", "folk-acoustic", "funk-soul", "hiphop", "house",
  "indie", "jazz", "orchestral", "pop", "rock", "trap", "world",
] as const;
export const MOODS = ["calm", "cool", "dark", "emotional", "epic", "feelgood", "inspiring", "playful", "tense", "upbeat"] as const;
/** Format: what kind of film it is. */
export const FORMATS = ["commercial", "movie", "music-video", "short-film", "trailer"] as const;
/** Subject: what it's about / the sector (a car brand's commercial = format commercial + subject automotive). */
export const SUBJECTS = ["automotive", "beauty", "design", "fashion", "food-drink", "health", "humans", "sports", "tech", "travel"] as const;
/** A scale, so it keeps this order (not A–Z). */
export const ENERGIES = ["low", "mid", "high"] as const;

export const MAX_GENRES = 2;
export const MAX_MOODS = 2;
export const MAX_FORMATS = 2;
export const MAX_SUBJECTS = 2;

/** The rows that take your own options, with their tag prefix. */
export type Row = "genres" | "moods" | "formats" | "subjects";
export const ROW_PREFIX: Record<Row, string> = { genres: "g", moods: "m", formats: "k", subjects: "t" };
export const BUILT_IN: Record<Row, readonly string[]> = { genres: GENRES, moods: MOODS, formats: FORMATS, subjects: SUBJECTS };
export const ROW_MAX: Record<Row, number> = { genres: MAX_GENRES, moods: MAX_MOODS, formats: MAX_FORMATS, subjects: MAX_SUBJECTS };

export const genreTag = (g: string) => `g/${g}`;
export const moodTag = (m: string) => `m/${m}`;
export const formatTag = (k: string) => `k/${k}`;
export const subjectTag = (t: string) => `t/${t}`;
export const energyTag = (e: string) => `e/${e}`;
/** Rating 1–5 as a tag: ★1 … ★5 (a brief can search #★5). */
export const ratingTag = (n: number) => `★${n}`;
/** Where reviewed links go in Raindrop (collections with exactly these names). */
export const TOP_COLLECTION = "AAA"; // 5 stars
export const READ_COLLECTION = "Read"; // rated 1–4 stars, or has a note
export const SFX_TAG = "s/sfx"; // saved for the sound design
export const MIX_TAG = "s/mix"; // saved for the mix
export const SYNC_TAG = "s/sync"; // saved for the sync
/** "Not for review": a save that doesn't need reviewing (not a reference, or not a useful one). */
export const NOT_FOR_REVIEW_TAG = "x/not-for-review";
/** Older tag with the same meaning (the "Not useful" button, before 2026-12-03); still honoured. */
export const NOT_USEFUL_TAG = "x/not-useful";
const SET_ASIDE = [NOT_FOR_REVIEW_TAG, NOT_USEFUL_TAG];

/** Tags that belong to this scheme (replaced when saving); anything else on a link is left alone. */
export function isSchemeTag(t: string): boolean {
  return /^(g|m|k|t|e|s|x)\//i.test(t) || /^★[1-5]$/.test(t);
}

/** Already reviewed: has a genre, or was marked "not for review". */
export function isReviewed(b: Pick<Bookmark, "tags">): boolean {
  return b.tags.some((t) => /^g\//i.test(t) || SET_ASIDE.includes(t.toLowerCase()));
}

/** Marked "not for review": left out of "already tagged" and Find references. */
export function isSetAside(b: Pick<Bookmark, "tags">): boolean {
  return b.tags.some((t) => SET_ASIDE.includes(t.toLowerCase()));
}

/** How an option is shown: "hiphop" → "hip-hop", "food-drink" → "food & drink", "short-film" → "short film". */
export function optionLabel(o: string): string {
  if (o === "hiphop") return "hip-hop";
  if (o === "food-drink") return "food & drink";
  return o.replace(/-/g, " ");
}

/** A typed option name as a tag value: lower case, words joined with "-" ("Lo-fi Beats" → "lo-fi-beats"). */
export function normalizeOption(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[gmkt]\//, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

const byLabel = (a: string, b: string) => optionLabel(a).localeCompare(optionLabel(b));

/** A row's options, A–Z: built-in plus your own (from Raindrop tags and ones just added with "+"). */
export function rowOptions(row: Row, raindropTags: string[], added: string[] = []): string[] {
  const prefix = `${ROW_PREFIX[row]}/`;
  const own = raindropTags.filter((t) => t.toLowerCase().startsWith(prefix)).map((t) => t.slice(prefix.length).toLowerCase());
  // Subjects tagged k/… before Kind was split into Format + Subject belong in Subject, not Format.
  const fromOldKinds =
    row === "subjects" ? raindropTags.map((t) => t.toLowerCase()).filter((t) => t.startsWith("k/") && SUBJECTS.includes(t.slice(2) as never)).map((t) => t.slice(2)) : [];
  const exclude = row === "formats" ? (SUBJECTS as readonly string[]) : [];
  const all = [...BUILT_IN[row], ...own, ...fromOldKinds, ...added].filter((o) => o && !exclude.includes(o));
  return [...new Set(all)].sort(byLabel);
}

export interface ReviewChoice {
  genres: string[];
  moods: string[];
  formats: string[];
  subjects: string[];
  energy: string | null;
  /** 1–5 stars, or none. */
  rating: number | null;
  sfx: boolean;
  mix: boolean;
  sync: boolean;
}

export const emptyChoice = (): ReviewChoice => ({
  genres: [],
  moods: [],
  formats: [],
  subjects: [],
  energy: null,
  rating: null,
  sfx: false,
  mix: false,
  sync: false,
});

/** The scheme tags a link already has, as a choice (for going back, or links tagged before). */
export function choiceFromTags(tags: string[]): ReviewChoice {
  const lower = tags.map((t) => t.toLowerCase());
  const withPrefix = (p: string) => lower.filter((t) => t.startsWith(`${p}/`)).map((t) => t.slice(p.length + 1));
  const kinds = withPrefix("k");
  const isSubject = (k: string) => (SUBJECTS as readonly string[]).includes(k);
  const r = tags.map((t) => /^★([1-5])$/.exec(t)).find(Boolean);
  return {
    genres: withPrefix("g"),
    moods: withPrefix("m"),
    formats: kinds.filter((k) => !isSubject(k)),
    // Old k/automotive etc. (from before the split) show as subjects; saving writes them as t/….
    subjects: [...new Set([...withPrefix("t"), ...kinds.filter(isSubject)])],
    energy: ENERGIES.find((e) => lower.includes(`e/${e}`)) ?? null,
    rating: r ? Number(r[1]) : null,
    sfx: lower.includes(SFX_TAG),
    mix: lower.includes(MIX_TAG),
    sync: lower.includes(SYNC_TAG),
  };
}

export function tagsFromChoice(c: ReviewChoice): string[] {
  return [
    ...c.genres.map(genreTag),
    ...c.moods.map(moodTag),
    ...c.formats.map(formatTag),
    ...c.subjects.map(subjectTag),
    ...(c.energy ? [energyTag(c.energy)] : []),
    ...(c.rating ? [ratingTag(c.rating)] : []),
    ...(c.sfx ? [SFX_TAG] : []),
    ...(c.mix ? [MIX_TAG] : []),
    ...(c.sync ? [SYNC_TAG] : []),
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
