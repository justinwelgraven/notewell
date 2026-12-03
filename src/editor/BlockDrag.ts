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
  /** Right before or after the dragged block itself: dropping here leaves it where it is. */
  stay?: boolean;
  /** The list this gap is in (its position), or -1 between top-level blocks. */
  parent: number;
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
  const own = (pos: number) => pos === from || pos === to;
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
    if (outside(v.pos)) gaps.push({ pos: v.pos, wrapIn, y, left: edit.left, right: edit.right, parent: -1 });
    else if (own(v.pos)) gaps.push({ pos: v.pos, wrapIn: null, y, left: edit.left, right: edit.right, parent: -1, stay: true });
  });
  const last = visible[visible.length - 1];
  if (last && outside(last.end)) gaps.push({ pos: last.end, wrapIn, y: last.rect.bottom + 3, left: edit.left, right: edit.right, parent: -1 });
  else if (last && own(last.end)) gaps.push({ pos: last.end, wrapIn: null, y: last.rect.bottom + 3, left: edit.left, right: edit.right, parent: -1, stay: true });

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
        if (outside(it.pos)) gaps.push({ pos: it.pos, wrapIn: null, y, left: it.rect.left, right: edit.right, parent: pos });
        else if (own(it.pos)) gaps.push({ pos: it.pos, wrapIn: null, y, left: it.rect.left, right: edit.right, parent: pos, stay: true });
      });
      const end = items[items.length - 1];
      if (end && outside(end.end)) gaps.push({ pos: end.end, wrapIn: null, y: end.rect.bottom + 2, left: end.rect.left, right: edit.right, parent: pos });
      else if (end && own(end.end)) gaps.push({ pos: end.end, wrapIn: null, y: end.rect.bottom + 2, left: end.rect.left, right: edit.right, parent: pos, stay: true });
      return true;
    });
  }
  return gaps;
}

/**
 * A CSS selector for a block's element, as its position among the editor's elements. The editor undoes any
 * style or class set directly on its own elements, so the drag animation is written into a separate
 * stylesheet with these selectors instead (nothing in the note changes until the drop).
 */
function selectorFor(view: EditorView, el: HTMLElement): string | null {
  const parts: string[] = [];
  let cur: HTMLElement | null = el;
  while (cur && cur !== view.dom) {
    const parent: HTMLElement | null = cur.parentElement;
    if (!parent) return null;
    parts.unshift(`:nth-child(${Array.prototype.indexOf.call(parent.children, cur) + 1})`);
    cur = parent;
  }
  return cur === view.dom ? `.note-body > ${parts.join(" > ")}` : null;
}

/** The dragged block's siblings (same list, or the top-level blocks), measured when the drag starts. */
interface Sib {
  pos: number;
  el: HTMLElement;
  sel: string;
  top: number;
  bottom: number;
}
function collectSiblings(view: EditorView, src: Block): { parent: number; sibs: Sib[] } {
  const doc = view.state.doc;
  const sibs: Sib[] = [];
  const add = (pos: number) => {
    const el = domOf(view, pos);
    if (!el || !el.offsetParent) return; // folded (hidden) blocks don't take part
    const sel = selectorFor(view, el);
    if (!sel) return;
    const r = el.getBoundingClientRect();
    sibs.push({ pos, el, sel, top: r.top, bottom: r.bottom });
  };
  if (src.isItem) {
    const $b = doc.resolve(src.pos);
    const start = $b.start();
    $b.parent.forEach((_c, off) => add(start + off));
    return { parent: $b.before(), sibs };
  }
  doc.forEach((_c, off) => add(off));
  return { parent: -1, sibs };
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
    startY: number;
    startScroll: number;
    parent: number;
    sibs: Sib[];
    srcIdx: number;
    step: number; // how far the others move to fill the dragged block's place
    shifts: Map<string, number>;
    srcSel: string | null;
    sheet: HTMLStyleElement;
  } | null = null;
  hideTimer: ReturnType<typeof setTimeout> | undefined;
  scrollRaf = 0;
  scroller: HTMLElement | null = null;
  /** Pressed on the grab area but not moved yet: a click (cursor to the line) or the start of a drag. */
  pending: { block: Block; x: number; y: number; pointerId: number; touch: boolean } | null = null;

  constructor(public view: EditorView) {
    this.handle = document.createElement("button");
    this.handle.type = "button";
    this.handle.className = "block-handle";
    this.handle.tabIndex = -1;
    this.handle.setAttribute("aria-label", "Drag to move");
    // The whole margin left of a block is the grab area; the grip icon sits at its right end, by the text.
    this.handle.innerHTML = `<span class="block-grip">${GRIP}</span>`;
    this.line = document.createElement("div");
    this.line.className = "block-drop-line";
    document.body.append(this.handle, this.line);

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
    const gripH = 22;
    const gripW = 20;
    // List items: left of the bullet/checkbox (which sits in the item's own indent).
    // Headings: left of their collapse arrow (FoldSections), which takes the 26px next to the text.
    const bulletRoom = b.isItem ? 22 : el.querySelector(":scope > .fold-toggle") ? 26 : 0;
    const right = Math.max(gripW + 2, r.left - bulletRoom - 2);
    // Grab area: from the note column's left edge to just before the text; as tall as the block
    // (a list item: its own line, so nested items keep their own handles).
    const sc = this.getScroller();
    const colLeft = Math.max(0, sc ? sc.getBoundingClientRect().left : r.left - 120);
    const left = Math.min(colLeft, right - gripW);
    const top = b.isItem ? fr.top : r.top;
    const height = Math.max(gripH, b.isItem ? lineH : Math.min(r.height, 400));
    this.handle.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    this.handle.style.width = `${Math.round(right - left)}px`;
    this.handle.style.height = `${Math.round(height)}px`;
    // The grip icon itself lines up with the first line of text.
    this.handle.style.setProperty("--grip-top", `${Math.round(fr.top - top + (lineH - gripH) / 2)}px`);
    this.handle.classList.add("is-shown");
  }

  scheduleHide() {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!this.dragging) this.handle.classList.remove("is-shown");
    }, 350);
  }

  onHover = (e: MouseEvent) => {
    if (isTouch || this.dragging || this.pending) return;
    const editRect = this.view.dom.getBoundingClientRect();
    const sc = this.getScroller();
    const colLeft = sc ? sc.getBoundingClientRect().left : editRect.left - 60;
    const inside = e.clientY >= editRect.top && e.clientY <= editRect.bottom && e.clientX >= colLeft && e.clientX <= editRect.right + 20;
    if (!inside || !this.view.dom.isConnected) return this.scheduleHide();
    // In the margin (or over the grab area itself) the block is picked by height alone.
    const b = blockAtCoords(this.view, Math.max(e.clientX, editRect.left + 2), e.clientY);
    if (!b) return this.scheduleHide();
    clearTimeout(this.hideTimer);
    if (!this.current || this.current.pos !== b.pos || this.current.node !== b.node) this.place(b);
  };

  onScroll = () => {
    if (this.dragging) {
      // Landing places were measured at the start; track() allows for how far the note has scrolled.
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
    this.handle.setPointerCapture(e.pointerId);
    this.pending = { block: this.current, x: e.clientX, y: e.clientY, pointerId: e.pointerId, touch: e.pointerType === "touch" };
    this.handle.addEventListener("pointermove", this.onPendingMove);
    this.handle.addEventListener("pointerup", this.onPendingUp);
    this.handle.addEventListener("pointercancel", this.onPendingCancel);
  };

  clearPending() {
    this.handle.removeEventListener("pointermove", this.onPendingMove);
    this.handle.removeEventListener("pointerup", this.onPendingUp);
    this.handle.removeEventListener("pointercancel", this.onPendingCancel);
    this.pending = null;
  }

  onPendingMove = (e: PointerEvent) => {
    const p = this.pending;
    if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return;
    this.clearPending();
    this.startDrag(p.block, p.x, p.y, p.pointerId, p.touch);
    this.onMove(e);
  };

  /** A click in the margin: put the cursor at the start of that line (as clicking there did before). */
  onPendingUp = () => {
    const p = this.pending;
    this.clearPending();
    try {
      this.handle.releasePointerCapture(p?.pointerId ?? 0);
    } catch {}
    if (!p) return;
    const { state } = this.view;
    if (state.doc.nodeAt(p.block.pos) !== p.block.node) return;
    try {
      this.view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(p.block.pos + 1))));
    } catch {}
    this.view.focus();
  };

  onPendingCancel = () => this.clearPending();

  startDrag(src: Block, startX: number, startY: number, pointerId: number, touch: boolean) {
    const e = { clientX: startX, clientY: startY, pointerId, pointerType: touch ? "touch" : "mouse" };
    const srcEl = domOf(this.view, src.pos);
    const left = srcEl?.getBoundingClientRect().left ?? e.clientX;
    const { parent, sibs } = collectSiblings(this.view, src);
    const srcIdx = sibs.findIndex((x) => x.pos === src.pos);
    const me = sibs[srcIdx];
    const next = sibs[srcIdx + 1];
    const prev = sibs[srcIdx - 1];
    const step = me ? (next ? next.top - me.top : me.bottom - me.top + (prev ? me.top - prev.bottom : 8)) : 0;
    const sheet = document.createElement("style");
    document.head.appendChild(sheet);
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
      startY: e.clientY,
      startScroll: this.getScroller()?.scrollTop ?? 0,
      parent,
      sibs,
      srcIdx,
      step,
      shifts: new Map(),
      srcSel: srcEl ? selectorFor(this.view, srcEl) : null,
      sheet,
    };
    document.body.classList.add("is-block-dragging");
    this.handle.classList.remove("is-shown");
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
    const scrolled = (this.getScroller()?.scrollTop ?? 0) - d.startScroll;
    const follow = Math.round(d.lastY - d.startY + scrolled);
    // Landing places were measured before scrolling: compare in those coordinates.
    const drop = pickGap(d.gaps, d.lastX - d.grabDx, d.lastY + scrolled, d.drop);
    d.drop = drop;
    // Same list (or both top-level): the others slide apart to show where it lands — no line needed.
    const slide = !!drop && !drop.stay && !drop.wrapIn && drop.parent === d.parent && d.srcIdx >= 0;
    let target = d.srcIdx;
    if (slide) {
      const i = d.sibs.findIndex((x) => x.pos === drop!.pos);
      target = i >= 0 ? i : d.sibs.length;
    }
    let changed = false;
    d.sibs.forEach((x, k) => {
      if (k === d.srcIdx) return;
      const dy = k > d.srcIdx && k < target ? -d.step : k >= target && k < d.srcIdx ? d.step : 0;
      if ((d.shifts.get(x.sel) ?? 0) !== dy) changed = true;
      d.shifts.set(x.sel, dy);
    });
    // The dragged block follows the pointer exactly (and stays under it while the note scrolls); the
    // others slide. All in one stylesheet (see selectorFor).
    let css = "";
    for (const x of d.sibs) {
      if (x.sel === d.srcSel) continue;
      const dy = d.shifts.get(x.sel) ?? 0;
      css += `${x.sel}{transform:translateY(${dy}px);transition:transform 160ms cubic-bezier(.2,.8,.3,1)}\n`;
    }
    if (d.srcSel)
      css += `${d.srcSel}{transform:translateY(${follow}px);transition:none;position:relative;z-index:5;background:var(--surface);border-radius:4px;box-shadow:0 0 0 8px var(--surface),0 0 0 9px var(--border),0 10px 28px 6px rgba(0,0,0,.18);pointer-events:none}\n`;
    if (changed || d.sheet.textContent !== css) d.sheet.textContent = css;
    // Into another list / out of a list / another indent: a line shows the spot.
    if (!drop || drop.stay || slide) {
      this.line.classList.remove("is-shown");
      return;
    }
    this.line.style.transform = `translate(${Math.round(drop.left)}px, ${Math.round(drop.y - scrolled - 1.5)}px)`;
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
        if (sc.scrollTop !== before) this.track();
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
    // Put everything back at once (no animation): the move itself lays the blocks out the same way.
    d?.sheet.remove();
    document.body.classList.remove("is-block-dragging");
    this.line.classList.remove("is-shown");
    this.dragging = null;
  }

  onUp = () => {
    const d = this.dragging;
    this.finish();
    if (!d?.drop || d.drop.stay) return;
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
