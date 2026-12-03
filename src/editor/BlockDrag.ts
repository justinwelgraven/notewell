/**
 * Reorder blocks by dragging. A grip appears left of the block (or list item) under the pointer — on touch
 * screens, left of the block holding the cursor. Dragging it shows a line where the block will land.
 *  - A list item moves between list items (any list of the same kind, any depth, its sub-items go along);
 *    dropped between ordinary blocks it becomes a new list of its own.
 *  - Any other block moves between top-level blocks. A collapsed heading takes its whole section along.
 * Pointer events only, no HTML5 drag-and-drop (that gets stuck in the desktop apps, see NoteImage).
 * Keyboard: Alt+Shift+↑/↓ moves the current block or list item one place.
 */
import { Extension } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { sectionEnd } from "./FoldSections";

const ITEM_TYPES = new Set(["listItem", "taskItem"]);
const isTouch = typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches;

interface Block {
  pos: number;
  node: PMNode;
  isItem: boolean;
}

/** The block (innermost list item, else top-level block) at document position `p`. */
function blockAtPos(doc: PMNode, p: number, inside = -1): Block | null {
  const $p = doc.resolve(Math.max(0, Math.min(p, doc.content.size)));
  for (let d = $p.depth; d > 0; d--) {
    const n = $p.node(d);
    if (ITEM_TYPES.has(n.type.name)) return { pos: $p.before(d), node: n, isItem: true };
  }
  if ($p.depth >= 1) return { pos: $p.before(1), node: $p.node(1), isItem: false };
  if (inside >= 0 && doc.resolve(inside).depth === 0) {
    const n = doc.nodeAt(inside);
    if (n) return { pos: inside, node: n, isItem: false };
  }
  const after = $p.nodeAfter;
  return after ? { pos: $p.pos, node: after, isItem: false } : null;
}

function blockAtCoords(view: EditorView, x: number, y: number): Block | null {
  const r = view.dom.getBoundingClientRect();
  const hit = view.posAtCoords({ left: Math.min(Math.max(x, r.left + 2), r.right - 2), top: y });
  if (!hit) return null;
  return blockAtPos(view.state.doc, hit.pos, hit.inside);
}

/** Top-level ancestor of a block. */
function topLevel(doc: PMNode, pos: number): Block | null {
  const $p = doc.resolve(pos);
  if ($p.depth === 0) {
    const n = doc.nodeAt(pos);
    return n ? { pos, node: n, isItem: false } : null;
  }
  return { pos: $p.before(1), node: $p.node(1), isItem: false };
}

function domOf(view: EditorView, pos: number): HTMLElement | null {
  const d = view.nodeDOM(pos);
  return d instanceof HTMLElement ? d : null;
}

/** What gets moved: the block, a collapsed heading's whole section, or the whole list for a lone item. */
function sourceRange(doc: PMNode, b: Block): { from: number; to: number; content: Fragment } {
  let from = b.pos;
  let to = b.pos + b.node.nodeSize;
  if (b.node.type.name === "heading" && b.node.attrs.collapsed) to = sectionEnd(doc, b.pos);
  const content = doc.slice(from, to).content;
  if (b.isItem) {
    const $b = doc.resolve(b.pos);
    if ($b.parent.childCount === 1) {
      // Removing the only item removes its list too.
      from = $b.before();
      to = $b.after();
    }
  }
  return { from, to, content };
}

/** Moves `b` to gap position `gap` (between blocks). `wrapIn`: list type to wrap a list item in. */
function moveTr(state: EditorState, b: Block, gap: number, wrapIn: string | null): Transaction | null {
  const { from, to, content } = sourceRange(state.doc, b);
  if (gap >= from && gap <= to) return null;
  let insert = content;
  if (wrapIn) {
    const type = state.schema.nodes[wrapIn];
    if (!type) return null;
    insert = Fragment.from(type.create(null, content));
  }
  const tr = state.tr;
  let at: number;
  if (gap > to) {
    tr.insert(gap, insert);
    tr.delete(from, to);
    at = gap - (to - from);
  } else {
    tr.delete(from, to);
    tr.insert(gap, insert);
    at = gap;
  }
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + 1, tr.doc.content.size))));
  } catch {}
  return tr.scrollIntoView();
}

interface Drop {
  gap: number;
  wrapIn: string | null;
  lineY: number;
  lineLeft: number;
  lineRight: number;
}

/** Where a dragged block would land with the pointer at (x, y). */
function dropTarget(view: EditorView, src: Block, x: number, y: number): Drop | null {
  const doc = view.state.doc;
  const edit = view.dom.getBoundingClientRect();
  const over = blockAtCoords(view, x, y);
  if (!over) return null;
  const srcType = src.node.type.name;
  let target: Block | null = null;
  let wrapIn: string | null = null;
  if (src.isItem && over.isItem && over.node.type.name === srcType) target = over;
  else {
    target = topLevel(doc, over.pos);
    if (src.isItem) wrapIn = doc.resolve(src.pos).parent.type.name;
  }
  if (!target) return null;
  const el = domOf(view, target.pos);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  // For a list item, decide by its own first line (its sub-items are list items of their own).
  const first = target.isItem ? (el.firstElementChild as HTMLElement | null) ?? el : el;
  const fr = first.getBoundingClientRect();
  const before = y < fr.top + fr.height / 2;
  let gap = before ? target.pos : target.pos + target.node.nodeSize;
  // After a collapsed heading = after its whole (hidden) section.
  if (!before && target.node.type.name === "heading" && target.node.attrs.collapsed) gap = sectionEnd(doc, target.pos);
  const { from, to } = sourceRange(doc, src);
  if (gap >= from && gap <= to) return null;
  const lineY = before ? rect.top - 2 : rect.bottom + 2;
  return { gap, wrapIn, lineY, lineLeft: target.isItem ? rect.left : edit.left, lineRight: edit.right };
}

/** Alt+Shift+↑/↓: swap the current block / list item with its neighbour. */
function moveBy(view: EditorView, dir: -1 | 1): boolean {
  const { state } = view;
  const b = blockAtPos(state.doc, state.selection.head);
  if (!b) return false;
  const $b = state.doc.resolve(b.pos);
  const index = $b.index();
  const parent = $b.parent;
  const sib = index + dir;
  if (sib < 0 || sib >= parent.childCount) return false;
  const start = $b.start();
  let off = start;
  for (let i = 0; i < sib; i++) off += parent.child(i).nodeSize;
  const sibling = parent.child(sib);
  const gap = dir < 0 ? off : off + sibling.nodeSize;
  const node = b.node;
  const tr = state.tr;
  if (dir < 0) {
    tr.delete(b.pos, b.pos + node.nodeSize).insert(gap, node);
    tr.setSelection(TextSelection.near(tr.doc.resolve(gap + 1 + (state.selection.head - b.pos - 1))));
  } else {
    tr.insert(gap, node).delete(b.pos, b.pos + node.nodeSize);
    const at = gap - node.nodeSize;
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1 + (state.selection.head - b.pos - 1))));
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

const GRIP =
  '<svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><g fill="currentColor"><circle cx="3.5" cy="3" r="1.5"/><circle cx="8.5" cy="3" r="1.5"/><circle cx="3.5" cy="8" r="1.5"/><circle cx="8.5" cy="8" r="1.5"/><circle cx="3.5" cy="13" r="1.5"/><circle cx="8.5" cy="13" r="1.5"/></g></svg>';

class DragView {
  handle: HTMLButtonElement;
  line: HTMLDivElement;
  current: Block | null = null;
  dragging: { src: Block; drop: Drop | null; srcEl: HTMLElement | null; pointerId: number; lastY: number; lastX: number } | null =
    null;
  hideTimer: ReturnType<typeof setTimeout> | undefined;
  scrollRaf = 0;
  scroller: HTMLElement | null = null;

  constructor(public view: EditorView) {
    this.handle = document.createElement("button");
    this.handle.type = "button";
    this.handle.className = "block-handle";
    this.handle.tabIndex = -1;
    this.handle.title = "Drag to move";
    this.handle.setAttribute("aria-label", "Drag to move");
    this.handle.innerHTML = GRIP;
    this.line = document.createElement("div");
    this.line.className = "block-drop-line";
    document.body.append(this.handle, this.line);

    this.handle.addEventListener("pointerdown", this.onDown);
    this.handle.addEventListener("mouseenter", () => clearTimeout(this.hideTimer));
    this.handle.addEventListener("mouseleave", () => this.scheduleHide());
    document.addEventListener("mousemove", this.onHover, { passive: true });
    window.addEventListener("scroll", this.onScroll, true);
    window.addEventListener("resize", this.onScroll);
  }

  getScroller(): HTMLElement | null {
    if (this.scroller?.isConnected) return this.scroller;
    let el: HTMLElement | null = this.view.dom.parentElement;
    while (el && el !== document.body) {
      const s = getComputedStyle(el).overflowY;
      if ((s === "auto" || s === "scroll") && el.scrollHeight > el.clientHeight) break;
      el = el.parentElement;
    }
    this.scroller = el && el !== document.body ? el : null;
    return this.scroller;
  }

  place(b: Block | null) {
    this.current = b;
    const el = b && this.view.editable ? domOf(this.view, b.pos) : null;
    if (!b || !el || !el.offsetParent) {
      this.handle.classList.remove("is-shown");
      return;
    }
    const r = el.getBoundingClientRect();
    const first = (b.isItem ? (el.firstElementChild as HTMLElement | null) : el) ?? el;
    const fr = first.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(first).lineHeight) || 24;
    const lineH = Math.min(fr.height || lh, lh);
    const h = 22;
    // List items: left of the bullet/checkbox (which sits in the item's own indent).
    // Headings: left of their collapse arrow (FoldSections), which takes the 26px next to the text.
    const bulletRoom = b.isItem ? 22 : el.querySelector(":scope > .fold-toggle") ? 26 : 0;
    const left = Math.max(2, r.left - bulletRoom - h - 2);
    const top = fr.top + (lineH - h) / 2;
    this.handle.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    this.handle.classList.add("is-shown");
  }

  scheduleHide() {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!this.dragging) this.handle.classList.remove("is-shown");
    }, 350);
  }

  onHover = (e: MouseEvent) => {
    if (isTouch || this.dragging) return;
    if (e.target === this.handle || this.handle.contains(e.target as Node)) return;
    const editRect = this.view.dom.getBoundingClientRect();
    const inside =
      e.clientY >= editRect.top && e.clientY <= editRect.bottom && e.clientX >= editRect.left - 60 && e.clientX <= editRect.right + 20;
    if (!inside || !this.view.dom.isConnected) return this.scheduleHide();
    const b = blockAtCoords(this.view, e.clientX, e.clientY);
    if (!b) return this.scheduleHide();
    clearTimeout(this.hideTimer);
    if (!this.current || this.current.pos !== b.pos || this.current.node !== b.node) this.place(b);
  };

  onScroll = () => {
    if (this.dragging) return;
    if (isTouch) this.update(this.view);
    else this.handle.classList.remove("is-shown");
  };

  /** Called on every editor update (touch: follow the cursor's block). */
  update(view: EditorView) {
    this.view = view;
    if (this.dragging) return;
    if (isTouch) {
      if (view.hasFocus()) this.place(blockAtPos(view.state.doc, view.state.selection.head));
      else this.place(null);
    } else if (this.current) {
      // Positions may have shifted: re-find the block under the handle next time the mouse moves.
      const n = view.state.doc.nodeAt(this.current.pos);
      if (n !== this.current.node) this.handle.classList.remove("is-shown");
    }
  }

  onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !this.current) return;
    e.preventDefault();
    e.stopPropagation();
    const src = this.current;
    const srcEl = domOf(this.view, src.pos);
    this.handle.setPointerCapture(e.pointerId);
    this.dragging = { src, drop: null, srcEl, pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
    srcEl?.classList.add("is-drag-source");
    document.body.classList.add("is-block-dragging");
    this.handle.addEventListener("pointermove", this.onMove);
    this.handle.addEventListener("pointerup", this.onUp);
    this.handle.addEventListener("pointercancel", this.onCancel);
    this.autoScroll();
  };

  onMove = (e: PointerEvent) => {
    const d = this.dragging;
    if (!d) return;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    this.track();
  };

  track() {
    const d = this.dragging;
    if (!d) return;
    d.drop = dropTarget(this.view, d.src, d.lastX, d.lastY);
    if (!d.drop) {
      this.line.classList.remove("is-shown");
      return;
    }
    this.line.style.transform = `translate(${Math.round(d.drop.lineLeft)}px, ${Math.round(d.drop.lineY - 1)}px)`;
    this.line.style.width = `${Math.max(40, Math.round(d.drop.lineRight - d.drop.lineLeft))}px`;
    this.line.classList.add("is-shown");
  }

  /** Scrolls the note while the pointer is near the top/bottom edge during a drag. */
  autoScroll = () => {
    const d = this.dragging;
    if (!d) return;
    const sc = this.getScroller();
    if (sc) {
      const r = sc.getBoundingClientRect();
      const edge = 48;
      let dy = 0;
      if (d.lastY < r.top + edge) dy = -Math.ceil((r.top + edge - d.lastY) / 4);
      else if (d.lastY > r.bottom - edge) dy = Math.ceil((d.lastY - (r.bottom - edge)) / 4);
      if (dy) {
        sc.scrollTop += dy;
        this.track();
      }
    }
    this.scrollRaf = requestAnimationFrame(this.autoScroll);
  };

  finish() {
    const d = this.dragging;
    cancelAnimationFrame(this.scrollRaf);
    this.handle.removeEventListener("pointermove", this.onMove);
    this.handle.removeEventListener("pointerup", this.onUp);
    this.handle.removeEventListener("pointercancel", this.onCancel);
    try {
      if (d) this.handle.releasePointerCapture(d.pointerId);
    } catch {}
    d?.srcEl?.classList.remove("is-drag-source");
    document.body.classList.remove("is-block-dragging");
    this.line.classList.remove("is-shown");
    this.dragging = null;
  }

  onUp = () => {
    const d = this.dragging;
    this.finish();
    if (!d?.drop) return;
    const { state } = this.view;
    // The document must not have changed under the drag (e.g. a sync): check the source is still there.
    if (state.doc.nodeAt(d.src.pos) !== d.src.node) return;
    const tr = moveTr(state, d.src, d.drop.gap, d.drop.wrapIn);
    if (tr) {
      this.view.dispatch(tr);
      this.view.focus();
    }
    this.handle.classList.remove("is-shown");
    this.current = null;
  };

  onCancel = () => this.finish();

  destroy() {
    this.finish();
    document.removeEventListener("mousemove", this.onHover);
    window.removeEventListener("scroll", this.onScroll, true);
    window.removeEventListener("resize", this.onScroll);
    this.handle.remove();
    this.line.remove();
  }
}

export const BlockDrag = Extension.create({
  name: "blockDrag",

  addKeyboardShortcuts() {
    return {
      "Alt-Shift-ArrowUp": () => moveBy(this.editor.view, -1),
      "Alt-Shift-ArrowDown": () => moveBy(this.editor.view, 1),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("blockDrag"),
        view: (view) => new DragView(view),
      }),
    ];
  },
});
