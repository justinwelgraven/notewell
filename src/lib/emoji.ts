/**
 * Emoji for the desktop editor: the ":" suggestions (editor/EmojiSuggest.ts) and the toolbar picker
 * (components/EmojiPicker.tsx). The list (src/editor/emojiData.json, made by scripts/make-emoji-data.mjs) loads the
 * first time it's needed, so it doesn't slow down starting the app.
 */

export interface Emoji {
  char: string;
  name: string;
  group: number;
  /** name + search words, lower case */
  search: string;
}

export interface EmojiSet {
  groups: string[];
  emoji: Emoji[];
}

let loading: Promise<EmojiSet> | null = null;
let loaded: EmojiSet | null = null;

export function loadEmoji(): Promise<EmojiSet> {
  loading ??= import("../editor/emojiData.json").then((m) => {
    const data = (m.default ?? m) as { groups: string[]; emoji: [string, string, number, string, number][] };
    loaded = {
      groups: data.groups,
      emoji: data.emoji.map(([char, name, group, words]) => ({
        char,
        name,
        group,
        search: `${name} ${words}`.toLowerCase(),
      })),
    };
    return loaded;
  });
  return loading;
}

/** The list if it's already loaded (the ":" suggestions answer synchronously). */
export function emojiNow(): EmojiSet | null {
  return loaded;
}

const RECENT_KEY = "notewell-emoji-recent";

export function recentEmoji(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(0, 24) : [];
  } catch {
    return [];
  }
}

export function rememberEmoji(char: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([char, ...recentEmoji().filter((c) => c !== char)].slice(0, 24)));
  } catch {}
}

/**
 * Emoji matching every word of the query: a name starting with the query first, then a word of the name starting
 * with it, then any search word containing it; recently used ones go first within each rank.
 */
export function searchEmoji(set: EmojiSet, query: string, limit = 60): Emoji[] {
  const q = query.toLowerCase().replace(/_/g, " ").trim();
  if (!q) return set.emoji.slice(0, limit);
  const words = q.split(/\s+/);
  const recent = recentEmoji();
  const scored: { e: Emoji; rank: number }[] = [];
  for (const e of set.emoji) {
    if (!words.every((w) => e.search.includes(w))) continue;
    const rank = e.name.startsWith(q) ? 0 : e.name.split(" ").some((w) => w.startsWith(words[0])) ? 1 : 2;
    scored.push({ e, rank: rank * 100 + (recent.includes(e.char) ? recent.indexOf(e.char) : 50) });
  }
  return scored.sort((a, b) => a.rank - b.rank).slice(0, limit).map((s) => s.e);
}
