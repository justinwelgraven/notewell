/**
 * Reorder blocks by dragging. A grip appears left of the block (or list item) under the pointer. Not on
 * touch screens (phone web app): there the grip is never shown. Dragging it shows a line where the block will land.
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
import { foldedRanges, sectionEnd } from "./FoldSections";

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

/** A place a dragged block can land: a document position plus where its line is drawn on screen. */
interface Gap {
  pos: number;
  wrapIn: string | null;
  y: number;
  left: number;
  right: number;
}

const LIST_FOR_ITEM: Record<string, string[]> = { listItem: ["bulletList", "orderedList"], taskItem: ["taskList"] };

/**
 * All landing places for `src`, measured once (and again after scrolling). Picking the nearest one is
 * steady, unlike asking "which block is under the pointer" on every move, which jumps across margins.
 */
function collectGaps(view: EditorView, src: Block): Gap[] {
  const doc = view.state.doc;
  const edit = view.dom.getBoundingClientRect();
  const { from, to } = sourceRange(doc, src);
  const outside = (pos: number) => pos < from || pos > to;
  const gaps: Gap[] = [];
  const wrapIn = src.isItem ? doc.resolve(src.pos).parent.type.name : null;

  // Between visible top-level blocks (a folded section counts as part of its heading).
  const hidden = foldedRanges(doc);
  const visible: { pos: number; end: number; rect: DOMRect }[] = [];
  doc.forEach((child, offset) => {
    if (hidden.some((r) => offset >= r.from && offset < r.to)) return;
    const el = domOf(view, offset);
    if (!el) return;
    const end = child.type.name === "heading" && child.attrs.collapsed ? sectionEnd(doc, offset) : offset + child.nodeSize;
    visible.push({ pos: offset, end, rect: el.getBoundingClientRect() });
  });
  visible.forEach((v, i) => {
    const prev = visible[i - 1];
    const y = prev ? (prev.rect.bottom + v.rect.top) / 2 : v.rect.top - 3;
    if (outside(v.pos)) gaps.push({ pos: v.pos, wrapIn, y, left: edit.left, right: edit.right });
  });
  const last = visible[visible.length - 1];
  if (last && outside(last.end)) gaps.push({ pos: last.end, wrapIn, y: last.rect.bottom + 3, left: edit.left, right: edit.right });

  // List items: between items of lists of the same kind, at every depth.
  if (src.isItem) {
    const lists = LIST_FOR_ITEM[src.node.type.name] ?? [];
    doc.descendants((node, pos) => {
      if (!lists.includes(node.type.name)) return true;
      if (pos >= from && pos < to) return false; // inside the dragged item
      const items: { pos: number; end: number; rect: DOMRect }[] = [];
      node.forEach((li, off) => {
        const p = pos + 1 + off;
        const el = domOf(view, p);
        if (el && el.offsetParent) items.push({ pos: p, end: p + li.nodeSize, rect: el.getBoundingClientRect() });
      });
      items.forEach((it, i) => {
        const prev = items[i - 1];
        const y = prev ? (prev.rect.bottom + it.rect.top) / 2 : it.rect.top - 2;
        if (outside(it.pos)) gaps.push({ pos: it.pos, wrapIn: null, y, left: it.rect.left, right: edit.right });
      });
      const end = items[items.length - 1];
      if (end && outside(end.end)) gaps.push({ pos: end.end, wrapIn: null, y: end.rect.bottom + 2, left: end.rect.left, right: edit.right });
      return true;
    });
  }
  return gaps;
}

/**
 * The nearest landing place to the pointer. Height decides; when several places sit at (almost) the
 * same height — the end of a nested list, or just before/after a list — the sideways position picks
 * the indent level. `x` is where the dragged item's own left edge is now (pointer minus the grab offset).
 * `current` is kept unless another place is clearly better, so the line doesn't flicker.
 */
function pickGap(gaps: Gap[], x: number, y: number, current: Gap | null): Gap | null {
  if (!gaps.length) return null;
  const minDy = Math.min(...gaps.map((g) => Math.abs(g.y - y)));
  const near = gaps.filter((g) => Math.abs(g.y - y) <= minDy + 10);
  const best = near.reduce((a, b) => (Math.abs(b.left - x) < Math.abs(a.left - x) ? b : a));
  if (current) {
    const cur = gaps.find((g) => g.pos === current.pos && g.wrapIn === current.wrapIn);
    if (cur && cur !== best) {
      const dyCur = Math.abs(cur.y - y);
      const dyBest = Math.abs(best.y - y);
      // Stay unless the new place is at least 8px closer, or clearly better on the indent.
      if (dyCur - dyBest < 8 && !(Math.abs(best.y - cur.y) < 4 && Math.abs(cur.left - x) - Math.abs(best.left - x) > 16)) return cur;
    }
  }
  return best;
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
  ghost: HTMLDivElement;
  dragging: {
    src: Block;
    gaps: Gap[];
    drop: Gap | null;
    srcEl: HTMLElement | null;
    pointerId: number;
    lastY: number;
    lastX: number;
    grabDx: number; // pointer x minus the item's left edge when grabbed
    touch: boolean;
  } | null = null;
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
    this.ghost = document.createElement("div");
    this.ghost.className = "block-drag-ghost";
    document.body.append(this.handle, this.line, this.ghost);

    this.handle.addEventListener("pointerdown", this.onDown);
    // iPhone: touching the grip must not take focus from the note — the keyboard would close and the
    // whole page would shift under the finger mid-drag.
    this.handle.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
    this.handle.addEventListener("mousedown", (e) => e.preventDefault());
    window.visualViewport?.addEventListener("resize", this.onScroll);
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
    if (isTouch) b = null; // no dragging on phones / touch screens (Justin, 2026-12-03)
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
    if (this.dragging) {
      // The page moved under the pointer: measure the landing places again.
      this.dragging.gaps = collectGaps(this.view, this.dragging.src);
      this.track();
      return;
    }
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
    const left = srcEl?.getBoundingClientRect().left ?? e.clientX;
    this.handle.setPointerCapture(e.pointerId);
    this.dragging = {
      src,
      gaps: collectGaps(this.view, src),
      drop: null,
      srcEl,
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
      grabDx: e.clientX - left,
      touch: e.pointerType === "touch",
    };
    srcEl?.classList.add("is-drag-source");
    document.body.classList.add("is-block-dragging");
    const label = src.node.textContent.trim() || (src.node.type.name === "table" ? "Table" : src.node.type.name === "noteImage" ? "Picture" : "Block");
    this.ghost.textContent = label.length > 48 ? label.slice(0, 46) + "…" : label;
    this.handle.addEventListener("pointermove", this.onMove);
    this.handle.addEventListener("pointerup", this.onUp);
    this.handle.addEventListener("pointercancel", this.onCancel);
    this.track();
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
    // The preview sits beside the pointer; on a phone above the finger so the finger doesn't hide it.
    const gw = this.ghost.offsetWidth || 120;
    const gx = Math.max(4, Math.min(d.lastX + (d.touch ? 28 : 14), window.innerWidth - gw - 4));
    const gy = Math.max(4, d.lastY + (d.touch ? -52 : 12));
    this.ghost.style.transform = `translate(${Math.round(gx)}px, ${Math.round(gy)}px)`;
    this.ghost.classList.add("is-shown");
    const drop = pickGap(d.gaps, d.lastX - d.grabDx, d.lastY, d.drop);
    d.drop = drop;
    if (!drop) {
      this.line.classList.remove("is-shown");
      return;
    }
    this.line.style.transform = `translate(${Math.round(drop.left)}px, ${Math.round(drop.y - 1.5)}px)`;
    this.line.style.width = `${Math.max(40, Math.round(drop.right - drop.left))}px`;
    this.line.classList.add("is-shown");
  }

  /** Scrolls the note while the pointer is near the top/bottom edge during a drag. */
  autoScroll = () => {
    const d = this.dragging;
    if (!d) return;
    const sc = this.getScroller();
    if (sc) {
      const r = sc.getBoundingClientRect();
      const vv = window.visualViewport;
      // On a phone the keyboard covers the bottom: the visible part ends at the visual viewport.
      const bottom = Math.min(r.bottom, vv ? vv.offsetTop + vv.height : r.bottom);
      const top = Math.max(r.top, vv ? vv.offsetTop : r.top);
      const edge = d.touch ? 64 : 48;
      let dy = 0;
      if (d.lastY < top + edge) dy = -Math.ceil((top + edge - d.lastY) / 5);
      else if (d.lastY > bottom - edge) dy = Math.ceil((d.lastY - (bottom - edge)) / 5);
      if (dy) {
        const before = sc.scrollTop;
        sc.scrollTop += Math.max(-14, Math.min(14, dy));
        if (sc.scrollTop !== before) {
          d.gaps = collectGaps(this.view, d.src);
          this.track();
        }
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
    this.ghost.classList.remove("is-shown");
    this.dragging = null;
  }

  onUp = () => {
    const d = this.dragging;
    this.finish();
    if (!d?.drop) return;
    const { state } = this.view;
    // The document must not have changed under the drag (e.g. a sync): check the source is still there.
    if (state.doc.nodeAt(d.src.pos) !== d.src.node) return;
    const tr = moveTr(state, d.src, d.drop.pos, d.drop.wrapIn);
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
    window.visualViewport?.removeEventListener("resize", this.onScroll);
    this.handle.remove();
    this.line.remove();
    this.ghost.remove();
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
