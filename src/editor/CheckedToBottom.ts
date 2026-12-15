/**
 * Setting "Move ticked items to the bottom" (Settings → Checklists, prefs.checkedToBottom).
 * Ticking an item moves it below the list's unticked items (to the top of the ticked ones). Ticking stamps
 * every item that has no place yet with one (`homeIndex`, saved with the note; fitted between the places
 * already known, so older lists work too); unticking puts an item back in that order among the unticked
 * items. Once nothing in the list is ticked, the stamps are cleared.
 * Only a single tick/untick (checkbox click, Ctrl/⌘+Enter) triggers it: nothing else in the note is reordered.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { getPrefs } from "../lib/prefs";
import { nodeAtSafe } from "./safeNode";

/** The task item whose checkbox the transaction toggled, if that's all it did. */
function toggledItem(tr: Transaction, before: EditorState, after: EditorState): number | null {
  if (tr.steps.length !== 1) return null;
  const json = tr.steps[0].toJSON() as { stepType?: string; pos?: number; from?: number; attr?: string };
  const pos = json.stepType === "attr" && json.attr === "checked" ? json.pos : json.stepType === "replaceAround" ? json.from : undefined;
  if (typeof pos !== "number") return null;
  const a = nodeAtSafe(before.doc, pos);
  const b = nodeAtSafe(after.doc, pos);
  if (!a || !b || a.type.name !== "taskItem" || b.type.name !== "taskItem") return null;
  if (!!a.attrs.checked === !!b.attrs.checked || a.content !== b.content) return null;
  return pos;
}

function moveItem(state: EditorState, pos: number): Transaction | null {
  const $p = state.doc.resolve(pos);
  const list = $p.parent;
  const start = $p.start();
  const index = $p.index();
  const ticked = !!list.child(index).attrs.checked;
  const tr = state.tr;

  // The list's order is remembered when items are ticked: each item gets homeIndex = its place.
  // Unticking puts an item back in that order. Items without a place yet (new items, or lists ticked
  // before this setting existed) get one fitted between their neighbours' places, so places already
  // remembered stay as they are.
  const items: PMNode[] = [];
  list.forEach((c) => items.push(c));
  if (ticked && items.some((c) => typeof c.attrs.homeIndex !== "number")) {
    let last = -1;
    items.forEach((c, i) => {
      const h = c.attrs.homeIndex;
      if (typeof h === "number") {
        if (!c.attrs.checked || i === index) last = Math.max(last, h);
        return;
      }
      last += 0.001;
      items[i] = c.type.create({ ...c.attrs, homeIndex: Math.round(last * 1000) / 1000 }, c.content, c.marks);
    });
  }

  const item = items[index];
  const others = items.filter((_c, i) => i !== index);
  let at: number; // index in `others` to insert before
  if (ticked) {
    at = others.map((c) => !c.attrs.checked).lastIndexOf(true) + 1; // right after the last unticked item
  } else {
    const home = typeof item.attrs.homeIndex === "number" ? item.attrs.homeIndex : Infinity;
    const lastUnticked = others.map((c) => !c.attrs.checked).lastIndexOf(true);
    // Before the first unticked item that came after it originally; else after the unticked ones.
    const before = others.findIndex((c, i) => i <= lastUnticked && !c.attrs.checked && typeof c.attrs.homeIndex === "number" && c.attrs.homeIndex > home);
    at = before >= 0 ? before : lastUnticked + 1;
  }
  const order = [...others.slice(0, at), item, ...others.slice(at)];
  // Nothing ticked any more: the remembered order has done its job.
  const final = order.some((c) => c.attrs.checked)
    ? order
    : order.map((c) => (c.attrs.homeIndex == null ? c : c.type.create({ ...c.attrs, homeIndex: null }, c.content, c.marks)));
  if (final.every((c, i) => c === list.child(i))) return null;
  tr.replaceWith(start, start + list.content.size, final);
  // Ticked with the keyboard while typing in it: the cursor goes along with the item.
  const head = state.selection.head;
  const old = list.child(index);
  if (head > pos && head < pos + old.nodeSize) {
    let newPos = start;
    for (const c of final) {
      if (c === item) break;
      newPos += c.nodeSize;
    }
    try {
      tr.setSelection(TextSelection.near(tr.doc.resolve(newPos + (head - pos))));
    } catch {}
  }
  return tr;
}

export const CheckedToBottom = Extension.create({
  name: "checkedToBottom",

  addGlobalAttributes() {
    return [
      {
        types: ["taskItem"],
        attributes: {
          homeIndex: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => {
              const v = el.getAttribute("data-home");
              return v == null ? null : Number(v);
            },
            renderHTML: (a) => (typeof a.homeIndex === "number" ? { "data-home": String(a.homeIndex) } : {}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("checkedToBottom"),
        appendTransaction: (trs, oldState, newState) => {
          if (!getPrefs().checkedToBottom || trs.length !== 1 || !trs[0].docChanged) return null;
          const pos = toggledItem(trs[0], oldState, newState);
          return pos == null ? null : moveItem(newState, pos);
        },
      }),
    ];
  },
});
