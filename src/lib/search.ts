import { attachmentText } from "../editor/NoteFile";
/**
 * The search box: words (all must appear, in any order; accents and case don't matter) plus filters typed
 * in the box: `tag:g/rock`, `notebook:Reviewed` (or `nb:`), `is:starred`, `is:pinned`, `is:reminder`.
 * Quotes keep spaces: `notebook:"Client work"`, `"exact phrase"`.
 */
import type { Note, Notebook } from "../types";

/** Lowercase, without accents ("Café" → "cafe"). */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Where the words occur in `text` (accent- and case-insensitive), as sorted, non-overlapping [start, end) ranges. */
export function wordRanges(text: string, words: string[]): [number, number][] {
  if (!words.length || !text) return [];
  const map: number[] = [];
  let folded = "";
  for (let i = 0; i < text.length; i++) {
    const f = fold(text[i]);
    for (let k = 0; k < f.length; k++) map.push(i);
    folded += f;
  }
  map.push(text.length);
  const out: [number, number][] = [];
  for (const w of words)
    for (let i = folded.indexOf(w); i !== -1; i = folded.indexOf(w, i + w.length)) out.push([map[i], map[i + w.length - 1] + 1]);
  out.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}

export interface ParsedSearch {
  words: string[];
  tags: string[];
  notebook: string | null;
  is: string[];
}

export function parseSearch(raw: string): ParsedSearch {
  const out: ParsedSearch = { words: [], tags: [], notebook: null, is: [] };
  const re = /(\w+):"([^"]*)"|(\w+):(\S+)|"([^"]*)"|(\S+)/g;
  for (let m: RegExpExecArray | null; (m = re.exec(raw)); ) {
    const key = (m[1] ?? m[3])?.toLowerCase();
    const val = m[2] ?? m[4];
    if (key && val != null && ["tag", "notebook", "nb", "is"].includes(key)) {
      if (key === "tag") out.tags.push(fold(val.replace(/^#/, "")));
      else if (key === "is") out.is.push(fold(val));
      else out.notebook = fold(val);
      continue;
    }
    const word = m[5] ?? m[6] ?? `${m[1] ?? m[3]}:${val}`;
    if (word.trim()) out.words.push(fold(word.trim()));
  }
  return out;
}

export function isEmptySearch(p: ParsedSearch): boolean {
  return !p.words.length && !p.tags.length && !p.notebook && !p.is.length;
}

/** Does a note match? Tags match exactly or as a prefix group ("tag:g" finds g/rock); notebooks by name start. */
export function matchesSearch(n: Note, p: ParsedSearch, notebooks: Notebook[]): boolean {
  if (p.tags.length) {
    const tags = n.tags.map(fold);
    if (!p.tags.every((t) => tags.some((x) => x === t || x.startsWith(`${t}/`)))) return false;
  }
  if (p.notebook) {
    const nb = notebooks.find((b) => b.id === n.notebookId);
    if (!nb || !fold(nb.name).startsWith(p.notebook)) return false;
  }
  for (const k of p.is) {
    if (k === "starred" && !n.starred) return false;
    if (k === "pinned" && !n.pinned) return false;
    if ((k === "reminder" || k === "reminders") && n.remindAt == null) return false;
  }
  if (p.words.length) {
    const hay = fold(`${n.title}\n${n.text}\n${n.tags.join(" ")}\n${attachmentText(n.content)}`);
    if (!p.words.every((w) => hay.includes(w))) return false;
  }
  return true;
}
