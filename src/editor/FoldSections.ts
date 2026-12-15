/**
 * Collapsible sections: a heading's section is every top-level block after it up to the next heading of the
 * same or a higher level. A chevron in the left margin of each heading folds it; the state is the heading's
 * `collapsed` attribute, so it is saved and synced with the note. Folded blocks are hidden with a node
 * decoration (they stay in the document, so copy/export/search are unaffected). If the cursor lands inside
 * a folded section (arrow keys, search, undo), that section opens again.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { nodeAtSafe } from "./safeNode";

export const foldKey = new PluginKey<DecorationSet>("foldSections");

/** End position (exclusive) of the section that starts with the top-level heading at `pos`. */
export function sectionEnd(doc: PMNode, pos: number): number {
  const heading = doc.nodeAt(pos);
  if (!heading || heading.type.name !== "heading") return pos + (heading?.nodeSize ?? 0);
  let end = pos + heading.nodeSize;
  const level = heading.attrs.level as number;
  let stop = false;
  doc.forEach((child, offset) => {
    if (stop || offset < end) return;
    if (child.type.name === "heading" && (child.attrs.level as number) <= level) {
      stop = true;
      return;
    }
    end = offset + child.nodeSize;
  });
  return end;
}

/** Folded ranges: [heading pos, body from, body to] for each collapsed heading whose body is non-empty. */
export function foldedRanges(doc: PMNode): { heading: number; from: number; to: number }[] {
  const out: { heading: number; from: number; to: number }[] = [];
  let hiddenUntil = -1;
  doc.forEach((child, offset) => {
    if (offset < hiddenUntil) return; // inside an outer folded section: its own fold doesn't matter
    if (child.type.name === "heading" && child.attrs.collapsed) {
      const to = sectionEnd(doc, offset);
      const from = offset + child.nodeSize;
      if (to > from) {
        out.push({ heading: offset, from, to });
        hiddenUntil = to;
      }
    }
  });
  return out;
}

function chevron(view: EditorView, pos: number, collapsed: boolean): HTMLElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `fold-toggle${collapsed ? " is-collapsed" : ""}`;
  b.contentEditable = "false";
  b.tabIndex = -1;
  b.setAttribute("aria-label", collapsed ? "Expand section" : "Collapse section");
  b.title = collapsed ? "Expand section" : "Collapse section";
  b.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  b.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleFold(view, pos);
  });
  return b;
}

export function toggleFold(view: EditorView, pos: number) {
  const node = nodeAtSafe(view.state.doc, pos);
  if (!node || node.type.name !== "heading") return;
  const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, collapsed: !node.attrs.collapsed });
  view.dispatch(tr.setMeta("addToHistory", false));
}

function buildDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  const folded = foldedRanges(doc);
  const hidden = (offset: number) => folded.some((r) => offset >= r.from && offset < r.to);
  doc.forEach((child, offset) => {
    if (hidden(offset)) {
      decos.push(Decoration.node(offset, offset + child.nodeSize, { class: "is-folded" }));
      return;
    }
    if (child.type.name !== "heading") return;
    const hasBody = sectionEnd(doc, offset) > offset + child.nodeSize;
    const collapsed = !!child.attrs.collapsed && hasBody;
    if (collapsed) decos.push(Decoration.node(offset, offset + child.nodeSize, { class: "is-collapsed" }));
    if (!hasBody) return;
    decos.push(
      Decoration.widget(offset + 1, (view) => chevron(view, offset, collapsed), {
        side: -1,
        ignoreSelection: true,
        key: `fold-${offset}-${collapsed ? 1 : 0}`,
      }),
    );
  });
  return DecorationSet.create(doc, decos);
}

export const FoldSections = Extension.create({
  name: "foldSections",

  addGlobalAttributes() {
    return [
      {
        types: ["heading"],
        attributes: {
          collapsed: {
            default: false,
            keepOnSplit: false,
            parseHTML: (el) => el.hasAttribute("data-collapsed"),
            renderHTML: (a) => (a.collapsed ? { "data-collapsed": "" } : {}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: foldKey,
        state: {
          init: (_, state) => buildDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? buildDecorations(tr.doc) : old),
        },
        props: {
          decorations: (state) => foldKey.getState(state),
        },
        // The cursor never stays inside a hidden section: open the section(s) it landed in.
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((t) => t.selectionSet || t.docChanged)) return null;
          const sel = state.selection;
          if (sel.from === 0 && sel.to === state.doc.content.size) return null; // select all / copy note
          const head = sel.head;
          const hit = foldedRanges(state.doc).filter((r) => r.from <= head && head < r.to);
          if (!hit.length) return null;
          const tr = state.tr;
          for (const r of hit) {
            const h = state.doc.nodeAt(r.heading);
            if (h) tr.setNodeMarkup(r.heading, undefined, { ...h.attrs, collapsed: false });
          }
          return tr.setMeta("addToHistory", false);
        },
      }),
    ];
  },
});
