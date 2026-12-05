import { useEditorState, type Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { foldedRanges } from "../editor/FoldSections";

/**
 * Outline: the note's headings as a clickable list beside the note (desktop). The section the cursor is in
 * is highlighted; headings inside a collapsed section are dimmed, and clicking one opens it (FoldSections
 * opens a section when the cursor lands inside).
 */

interface Item {
  pos: number;
  level: number;
  text: string;
  hidden: boolean;
}

export default function OutlinePanel({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed) return { items: [] as Item[], active: -1 };
      const { doc, selection } = ed.state;
      const folded = foldedRanges(doc);
      const items: Item[] = [];
      doc.forEach((node, pos) => {
        if (node.type.name !== "heading") return;
        items.push({
          pos,
          level: node.attrs.level as number,
          text: node.textContent.trim() || "Untitled section",
          hidden: folded.some((r) => pos >= r.from && pos < r.to),
        });
      });
      let active = -1;
      items.forEach((it, i) => {
        if (it.pos <= selection.from) active = i;
      });
      return { items, active };
    },
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  const go = (it: Item) => {
    const { state, view } = editor;
    const node = state.doc.nodeAt(it.pos);
    if (!node) return;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, it.pos + 1 + node.content.size)));
    view.focus();
    // Put the heading near the top of the note rather than just into view.
    requestAnimationFrame(() => {
      const dom = view.nodeDOM(it.pos);
      if (dom instanceof HTMLElement) dom.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  };

  const minLevel = Math.min(...s.items.map((i) => i.level), 3);
  return (
    <aside className="ep-outline" aria-label="Outline">
      <div className="ep-outline-head">Outline</div>
      {s.items.length === 0 ? (
        <p className="ep-outline-empty">Headings in this note show up here.</p>
      ) : (
        <nav>
          {s.items.map((it, i) => (
            <button
              key={`${it.pos}-${i}`}
              className={`ep-outline-item${i === s.active ? " is-active" : ""}${it.hidden ? " is-hidden" : ""}`}
              style={{ paddingLeft: 10 + (it.level - minLevel) * 14 }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go(it)}
              title={it.text}
            >
              {it.text}
            </button>
          ))}
        </nav>
      )}
    </aside>
  );
}
