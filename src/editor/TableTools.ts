/**
 * Tables (TipTap TableKit, no column resizing) plus a small bar above the table the cursor is in:
 * add a row / column, remove the current row / column, header row on/off, delete the table.
 * Tab / Shift+Tab move between cells (TableKit); Tab in the last cell adds a row.
 */
import { Extension, type Editor } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

export const Tables = TableKit.configure({ table: { resizable: false } });

/** Inserts a 3×3 table with a header row. */
export function insertTable(editor: Editor) {
  editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
}

const BUTTONS: { label: string; title: string; run: (e: Editor) => void; danger?: boolean }[] = [
  { label: "+ Row", title: "Add a row below", run: (e) => e.chain().focus().addRowAfter().run() },
  { label: "+ Column", title: "Add a column to the right", run: (e) => e.chain().focus().addColumnAfter().run() },
  { label: "− Row", title: "Remove this row", run: (e) => e.chain().focus().deleteRow().run() },
  { label: "− Column", title: "Remove this column", run: (e) => e.chain().focus().deleteColumn().run() },
  { label: "Header", title: "Header row on / off", run: (e) => e.chain().focus().toggleHeaderRow().run() },
  { label: "Delete table", title: "Delete the table", run: (e) => e.chain().focus().deleteTable().run(), danger: true },
];

class TableBar {
  bar: HTMLDivElement;
  constructor(
    public view: EditorView,
    public editor: Editor,
  ) {
    this.bar = document.createElement("div");
    this.bar.className = "table-bar";
    for (const b of BUTTONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = b.label;
      btn.title = b.title;
      if (b.danger) btn.className = "is-danger";
      btn.addEventListener("mousedown", (e) => e.preventDefault()); // keep the cursor in the table
      btn.addEventListener("click", () => b.run(this.editor));
      this.bar.appendChild(btn);
    }
    document.body.appendChild(this.bar);
    window.addEventListener("scroll", this.reposition, true);
    window.addEventListener("resize", this.reposition);
    this.view.dom.addEventListener("blur", this.onBlur);
  }

  onBlur = () => {
    // Clicking a bar button keeps focus (mousedown is prevented); anything else hides the bar.
    setTimeout(() => {
      if (!this.view.hasFocus()) this.bar.classList.remove("is-shown");
    }, 0);
  };

  tableDom(): HTMLElement | null {
    const { $from } = this.view.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === "table") {
        const dom = this.view.nodeDOM($from.before(d));
        return dom instanceof HTMLElement ? dom : null;
      }
    }
    return null;
  }

  reposition = () => {
    const el = this.view.editable && this.view.hasFocus() ? this.tableDom() : null;
    if (!el) {
      this.bar.classList.remove("is-shown");
      return;
    }
    const r = el.getBoundingClientRect();
    const h = this.bar.offsetHeight || 32;
    // Sits in the free space kept above every table (styles.css), never over the text.
    const top = r.top - h - 4;
    this.bar.style.transform = `translate(${Math.round(Math.max(4, r.left))}px, ${Math.round(top)}px)`;
    this.bar.classList.add("is-shown");
  };

  update(view: EditorView) {
    this.view = view;
    this.reposition();
  }

  destroy() {
    window.removeEventListener("scroll", this.reposition, true);
    window.removeEventListener("resize", this.reposition);
    this.view.dom.removeEventListener("blur", this.onBlur);
    this.bar.remove();
  }
}

export const TableTools = Extension.create({
  name: "tableTools",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({ key: new PluginKey("tableTools"), view: (view) => new TableBar(view, editor) })];
  },
});
