import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { fold, parseSearch } from "../lib/search";

/**
 * Highlights the search words in the open note (not saved in the note): every word of the search box
 * (filters like tag:… are left out), accent- and case-insensitive. One match is "current"; the match bar
 * in EditorPane steps through them (searchStep).
 */
interface State {
  decos: DecorationSet;
  hits: { from: number; to: number }[];
  current: number;
}
const key = new PluginKey<State>("searchHighlight");

/** Positions of every word in the document's text nodes. */
function findHits(doc: PMNode, words: string[]): { from: number; to: number }[] {
  if (!words.length) return [];
  const hits: { from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    // Fold character by character, remembering where each folded character came from.
    const map: number[] = [];
    let folded = "";
    for (let i = 0; i < node.text.length; i++) {
      const f = fold(node.text[i]);
      for (let k = 0; k < f.length; k++) map.push(i);
      folded += f;
    }
    map.push(node.text.length);
    for (const w of words) {
      for (let i = folded.indexOf(w); i !== -1; i = folded.indexOf(w, i + w.length)) {
        hits.push({ from: pos + map[i], to: pos + map[i + w.length - 1] + 1 });
      }
    }
  });
  return hits.sort((a, b) => a.from - b.from);
}

function build(doc: PMNode, words: string[], current: number): State {
  const hits = findHits(doc, words);
  const cur = hits.length ? Math.min(Math.max(current, 0), hits.length - 1) : -1;
  const decos = DecorationSet.create(
    doc,
    hits.map((h, i) => Decoration.inline(h.from, h.to, { class: i === cur ? "search-hit is-current" : "search-hit" })),
  );
  return { decos, hits, current: cur };
}

export const SearchHighlight = Extension.create({
  name: "searchHighlight",
  addStorage() {
    return { words: [] as string[] };
  },
  addProseMirrorPlugins() {
    const ext = this;
    return [
      new Plugin<State>({
        key,
        state: {
          init: (_, state) => build(state.doc, ext.storage.words, 0),
          apply: (tr, old) => {
            const meta = tr.getMeta(key) as { current?: number } | undefined;
            if (meta !== undefined || tr.docChanged) return build(tr.doc, ext.storage.words, meta?.current ?? old.current);
            return old;
          },
        },
        props: { decorations: (state) => key.getState(state)?.decos },
      }),
    ];
  },
});

function scrollToCurrent(editor: Editor) {
  requestAnimationFrame(() => editor.view.dom.querySelector(".search-hit.is-current")?.scrollIntoView({ block: "center" }));
}

/** Sets the words to highlight (from the raw search box text); scrolls the first match into view when asked. */
export function setSearchHighlight(editor: Editor, raw: string, scroll = false) {
  if (editor.isDestroyed) return;
  const words = parseSearch(raw).words;
  (editor.storage as unknown as Record<string, { words: string[] }>).searchHighlight.words = words;
  editor.view.dispatch(editor.state.tr.setMeta(key, { current: 0 }).setMeta("addToHistory", false));
  if (scroll && words.length) scrollToCurrent(editor);
}

/** Which match is current, and how many there are. */
export function searchMatches(state: Editor["state"]): { current: number; total: number } {
  const s = key.getState(state);
  return { current: s?.current ?? -1, total: s?.hits.length ?? 0 };
}

/** Next (1) / previous (-1) match, wrapping around; scrolls it into view. */
export function searchStep(editor: Editor, dir: 1 | -1) {
  const s = key.getState(editor.state);
  if (!s || !s.hits.length) return;
  const current = (s.current + dir + s.hits.length) % s.hits.length;
  editor.view.dispatch(editor.state.tr.setMeta(key, { current }).setMeta("addToHistory", false));
  scrollToCurrent(editor);
}
