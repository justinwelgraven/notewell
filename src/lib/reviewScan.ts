/**
 * One pass over all saved links (in the background, when the review screen opens), for:
 *  - the progress line: how many links don't have a genre yet
 *  - duplicates: the same video saved more than once (matched by video id, so youtu.be / shorts /
 *    watch?v= links of one video count as the same)
 * Plus a small per-device counter of links reviewed this week.
 */
import { bookmarksPage, type Bookmark } from "./raindrop";
import { isReviewed } from "./reviewTags";

/** What makes two links "the same video". */
export function duplicateKey(link: string): string {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    return link.trim().toLowerCase();
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "").toLowerCase();
  if (host === "youtu.be") return `yt:${u.pathname.slice(1).split("/")[0]}`;
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const v = u.searchParams.get("v");
    if (v) return `yt:${v}`;
    const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{6,})/);
    if (m) return `yt:${m[1]}`;
  }
  const vimeo = link.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeo) return `vimeo:${vimeo[1]}`;
  // Other sites: same address, ignoring "www.", tracking parameters, # and a trailing slash.
  return `${host}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
}

/** Groups of links that are the same video (only groups of 2 or more). */
export function findDuplicates(items: Bookmark[]): Bookmark[][] {
  const groups = new Map<string, Bookmark[]>();
  for (const b of items) {
    const k = duplicateKey(b.link);
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

export interface ScanResult {
  total: number;
  untagged: number;
  duplicates: Bookmark[][];
}

// ---- All links, read once per session (shared by the review screen and Find references) ----
let allLinks: Promise<Bookmark[]> | null = null;
let cached: Bookmark[] | null = null;
const progressListeners = new Set<(n: number) => void>();
/** Pages read so far: when reading stops halfway (connection lost), trying again continues here. */
let partial: { pages: Bookmark[][] } = { pages: [] };

/** Reads all links, a page at a time (about 40 requests for 2,000 links); later calls reuse them. */
export function loadAllLinks(onProgress?: (loaded: number) => void): Promise<Bookmark[]> {
  if (onProgress) progressListeners.add(onProgress);
  if (!allLinks) {
    allLinks = (async () => {
      const count = () => partial.pages.reduce((n, p) => n + p.length, 0);
      for (let page = partial.pages.length; ; page++) {
        const { items, done } = await bookmarksPage(page);
        partial.pages.push(items);
        progressListeners.forEach((l) => l(count()));
        if (done) break;
      }
      // Pages can overlap by a link or two if links were saved meanwhile.
      const seen = new Set<number>();
      const all = partial.pages.flat().filter((b) => !seen.has(b.id) && (seen.add(b.id), true));
      partial = { pages: [] };
      cached = all;
      return all;
    })();
    allLinks.catch(() => (allLinks = null)).finally(() => progressListeners.clear());
  }
  return allLinks.then(() => cached ?? []);
}

/** Keeps the session copy current after a save in the review screen. */
export function updateCachedLink(b: Bookmark) {
  if (cached) cached = cached.map((x) => (x.id === b.id ? b : x));
}
/** …and after links were moved to the Trash (merged duplicates). */
export function forgetCachedLinks(ids: number[]) {
  if (cached) cached = cached.filter((x) => !ids.includes(x.id));
}

export async function scanAll(onProgress?: (loaded: number) => void): Promise<ScanResult> {
  const all = await loadAllLinks(onProgress);
  return {
    total: all.length,
    untagged: all.filter((b) => !isReviewed(b)).length,
    duplicates: findDuplicates(all),
  };
}

// ---- Reviewed this week (per device) ----
const WEEK_KEY = "notewell-review-week";

/** ISO week, e.g. "2026-W49". */
export function isoWeek(d = new Date()): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function reviewedThisWeek(): number {
  try {
    const v = JSON.parse(localStorage.getItem(WEEK_KEY) ?? "null") as { week: string; count: number } | null;
    return v && v.week === isoWeek() ? v.count : 0;
  } catch {
    return 0;
  }
}

export function addReviewedThisWeek(delta: number): number {
  const count = Math.max(0, reviewedThisWeek() + delta);
  localStorage.setItem(WEEK_KEY, JSON.stringify({ week: isoWeek(), count }));
  return count;
}
