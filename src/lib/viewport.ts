/**
 * iPhone (Safari / Home Screen app) sizing for the web version.
 *
 * iOS doesn't shrink the page when the keyboard opens (it slides the page up instead), so while typing
 * the app is sized to the *visible* area (window.visualViewport) to keep the toolbar on screen.
 * The visible-area height can be stale after rotating or folding, so it's only used while a text
 * field actually has focus; otherwise the best full-height reading is used. Re-checked every second.
 * Results go to --app-height / --app-top (used by .app in styles.css) and html.keyboard-open.
 * While the keyboard slides in, iOS reports the size several times: a new size is applied once the
 * readings settle (120 ms quiet, 450 ms at most), in one step, and the line being typed on is kept
 * where it was on screen (or where it was tapped) — following every report made the app jump around.
 *
 * iPhone Duo, Home Screen app: after rotating, iOS shrank the app's window by 82pt (the status-bar
 * inset subtracted a second time) and clips anything drawn below it — not fixable from the page.
 * (A solid "black" status bar was tried against that, but then the Duo put the app's top under the
 * status-bar icons without reporting an inset, so index.html is back to "black-translucent".)
 */
import { isNativeIOS } from "./storage";
import { useEffect, useState } from "react";

function isTyping(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "TEXTAREA" || (tag === "INPUT" && !/^(button|checkbox|radio|range|submit|reset|file|color)$/i.test((el as HTMLInputElement).type));
}

// The iPhone app (Tauri iOS) behaves like a Home Screen app: full screen, under the status bar.
const isHomeScreen = () =>
  (navigator as unknown as { standalone?: boolean }).standalone === true ||
  matchMedia("(display-mode: standalone)").matches ||
  isNativeIOS;

/** Orientation as the device reports it (reliable, unlike heights). */
export function isPortrait(): boolean {
  const type = screen.orientation?.type;
  if (type) return type.startsWith("portrait");
  const angle = (window as unknown as { orientation?: number }).orientation;
  if (typeof angle === "number") return angle === 0 || angle === 180;
  return window.innerWidth <= window.innerHeight;
}

/** Measures a CSS length (e.g. "100lvh", "env(safe-area-inset-bottom)") in pixels. */
function cssLength(value: string, prop: "height" | "paddingTop" = "height"): number | null {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;visibility:hidden;";
  probe.style[prop] = value;
  document.body.appendChild(probe);
  const px = prop === "height" ? probe.getBoundingClientRect().height : parseFloat(getComputedStyle(probe).paddingTop);
  probe.remove();
  return Number.isFinite(px) ? Math.round(px) : null;
}

/** Every height reading the browser offers, for choosing a height and for Screen info. */
export function heightReadings() {
  const vv = window.visualViewport;
  return {
    width: window.innerWidth,
    portrait: isPortrait(),
    inner: window.innerHeight,
    client: document.documentElement.clientHeight,
    visual: vv ? Math.round(vv.height) : null,
  };
}

/** Extra diagnostics shown in Settings → Screen info. */
export function extraReadings() {
  return {
    vh: cssLength("100vh"),
    svh: cssLength("100svh"),
    lvh: cssLength("100lvh"),
    dvh: cssLength("100dvh"),
    safeTop: cssLength("env(safe-area-inset-top, 0px)", "paddingTop"),
    safeBottom: cssLength("env(safe-area-inset-bottom, 0px)", "paddingTop"),
    homeScreen: isHomeScreen(),
    screen: `${screen.width}×${screen.height}`,
  };
}

/**
 * The app's full height when the keyboard is down. Not every reading goes stale at once on iOS, and
 * the orientation and width are reliable, so pick the reading that fits: in portrait the height must be
 * larger than the width, in landscape smaller.
 */
function fullHeight(): number {
  const r = heightReadings();
  // Note: on the iPhone Duo, CSS 100lvh can report the full screen (951) while iOS only shows 869 of
  // the window, so sizing to lvh hides the bottom of the app. Use the window readings only.
  const values = [r.visual, r.inner, r.client].filter((v): v is number => typeof v === "number" && v > 100);
  if (!values.length) return window.innerHeight;
  const fitting = values.filter((v) => (r.portrait ? v > r.width : v < r.width));
  if (fitting.length) return Math.max(...fitting);
  return r.portrait ? Math.max(...values) : Math.min(...values);
}

/** The text cursor's box on screen and the box that scrolls it, or null when not typing in a note. */
function caretAndScroller(): { rect: DOMRect; scroller: HTMLElement } | null {
  const el = document.activeElement as HTMLElement | null;
  const sel = window.getSelection();
  if (!el?.isContentEditable || !sel?.rangeCount) return null;
  const range = sel.getRangeAt(0);
  let rect: DOMRect | undefined = range.getClientRects()[0];
  if (!rect || (!rect.height && !rect.top)) {
    // Cursor on an empty line: use that line's box instead.
    const node = range.startContainer;
    const host = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement) as Element | null;
    rect = host?.getBoundingClientRect();
  }
  if (!rect) return null;
  let scroller: HTMLElement | null = el;
  while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
    scroller = scroller.parentElement;
  }
  return scroller ? { rect, scroller } : null;
}

/** Where the cursor is on the screen (not the page: iOS slides the page up under the keyboard). */
function caretScreenY(): number | null {
  const c = caretAndScroller();
  if (!c) return null;
  return c.rect.top - (window.visualViewport?.offsetTop ?? 0);
}

/**
 * After the layout changed (keyboard opened, bars swapped): scroll the note so the cursor is back at
 * `screenY` — where it was, or where you tapped — as long as that's inside the visible part of the
 * note; otherwise just inside it. Without `screenY`, only scrolls when the cursor is out of view.
 */
function placeCaret(screenY: number | null) {
  const c = caretAndScroller();
  if (!c) return;
  const { rect, scroller } = c;
  const off = window.visualViewport?.offsetTop ?? 0;
  const box = scroller.getBoundingClientRect();
  const room = 32;
  const minY = box.top - off + room;
  const maxY = Math.max(minY, box.bottom - off - room - rect.height);
  const nowY = rect.top - off;
  const wantY = Math.min(Math.max(screenY ?? nowY, minY), maxY);
  const delta = nowY - wantY;
  if (Math.abs(delta) > 1) scroller.scrollTop += delta;
}

/**
 * Status bar on the side (iPhone Duo folded, upright, Home Screen app): the clock and network icons sit
 * in a vertical strip in the top-right corner, and iOS reports no safe-area inset for it. A normal
 * iPhone always reports a top inset there, so "Home Screen app, upright, touch, top inset 0" means
 * this strip: html.side-status then keeps the top-right corner clear (styles.css).
 */
function sideStatusStrip(envTop: number): boolean {
  return envTop === 0 && isHomeScreen() && isPortrait() && matchMedia("(pointer: coarse)").matches;
}

/**
 * iPhone Duo (Apple HIG "Designing for iPhone Duo", 2026-09): on the OUTER display (466 × 678 pt, folded) and on the
 * INNER display (669 × 951 pt) held sideways, toolbars / tab bars sit in a column on the trailing (right) edge, under
 * the status bar; only the inner display upright keeps horizontal bars. html.side-controls switches the note list's
 * and the note's bars into that column (styles.css). Screen size in points tells the two displays apart.
 */
export function duoDisplay(): "outer" | "inner" | null {
  const a = Math.min(screen.width, screen.height);
  const b = Math.max(screen.width, screen.height);
  const near = (x: number, y: number) => Math.abs(a - x) <= 2 && Math.abs(b - y) <= 2;
  // The window size decides (iOS has reported the outer display's screen size while unfolded); the screen size only
  // confirms it's a Duo. Both Duo displays are far squarer (~1.45:1) than other iPhones (~2.2:1).
  const w = window.innerWidth;
  const h = window.innerHeight;
  const short = Math.min(w, h);
  const ratio = Math.max(w, h) / Math.max(1, short);
  const duoScreen = near(466, 678) || near(669, 951) || near(678, 466) || near(951, 669);
  const squarePhone = matchMedia("(pointer: coarse)").matches && ratio < 1.75 && (duoScreen || /iPhone/.test(navigator.userAgent));
  if (!squarePhone) return null;
  if (short >= 380 && short <= 520) return "outer";
  if (short >= 600 && short <= 720) return "inner";
  return null;
}
function wantsSideControls(): boolean {
  if (!matchMedia("(pointer: coarse)").matches) return false;
  const duo = duoDisplay();
  return duo === "outer" || (duo === "inner" && window.innerWidth > window.innerHeight);
}

export function trackVisibleViewport() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  root.classList.add("vv-tracked");

  // What's applied now, and a reading waiting to settle. iOS reports the visible area several times
  // while the keyboard slides in; following every report made the app resize and jump in steps. So a
  // change is applied once the readings stop changing (or after 450 ms at most), in one go.
  type Reading = { keyboard: boolean; height: number; top: number };
  let applied: Reading | null = null;
  let pending: (Reading & { since: number; first: number }) | null = null;
  let timer = 0;
  // Where the cursor was on screen when you tapped into the note.
  let anchorY: number | null = null;

  const read = (): Reading => {
    const typing = isTyping();
    const full = fullHeight();
    const visible = vv ? vv.height : full;
    // Keyboard open = typing in a field AND the visible area is clearly shorter than the window.
    // (Never trust a visible height below 30% of the window: that's a stale value, not a keyboard.)
    const keyboard = !!vv && typing && full - visible > 120 && visible > full * 0.3;
    return { keyboard, height: Math.round(keyboard ? visible : full), top: Math.round(keyboard ? vv!.offsetTop : 0) };
  };

  const apply = (r: Reading) => {
    const before = applied;
    const layoutChanges = !before || before.keyboard !== r.keyboard || before.height !== r.height;
    // Keep the line you're typing on where it is on screen (or where you tapped).
    const anchor = layoutChanges && r.keyboard ? (anchorY ?? caretScreenY()) : null;
    applied = r;
    const h = `${r.height}px`;
    const t = `${r.top}px`;
    if (root.style.getPropertyValue("--app-height") !== h) root.style.setProperty("--app-height", h);
    if (root.style.getPropertyValue("--app-top") !== t) root.style.setProperty("--app-top", t);
    if (root.classList.contains("keyboard-open") !== r.keyboard) root.classList.toggle("keyboard-open", r.keyboard);
    // Never let the page itself stay scrolled: everything scrolls inside the app.
    if (!r.keyboard && (window.scrollY || window.scrollX)) window.scrollTo(0, 0);
    // After the browser has laid out the new sizes: cursor back where it was (or into view).
    if (layoutChanges && r.keyboard) requestAnimationFrame(() => requestAnimationFrame(() => placeCaret(anchor)));
    if (layoutChanges && r.keyboard) anchorY = null;
    if (!r.keyboard) anchorY = null;
  };

  const update = () => {
    // iPhone app: the native frame shrinks the web view together with the keyboard (in step with its animation),
    // so the page just fills the web view — no delayed correction, no caret repositioning (that was the jump).
    // The keyboard-open class comes from the frame (`setNativeKeyboard`).
    if (root.classList.contains("native-shell")) {
      pending = null;
      clearTimeout(timer);
      const h = `${window.innerHeight}px`;
      if (root.style.getPropertyValue("--app-height") !== h) root.style.setProperty("--app-height", h);
      if (root.style.getPropertyValue("--app-top") !== "0px") root.style.setProperty("--app-top", "0px");
      if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
      // The note area just got shorter while typing: keep the cursor's line above the keyboard.
      if (root.classList.contains("keyboard-open") && isTyping()) requestAnimationFrame(() => placeCaret(null));
      return;
    }
    const r = read();
    const now = performance.now();
    const same = (a: Reading | null) => !!a && a.keyboard === r.keyboard && a.height === r.height && a.top === r.top;
    if (same(applied)) {
      pending = null;
      clearTimeout(timer);
      return;
    }
    // Apply at once: the first reading; the keyboard going away (no empty band while it slides down);
    // or only the page offset moving while typing (iOS nudging the page).
    if (!applied || (applied.keyboard && !r.keyboard) || (applied.keyboard && r.keyboard && applied.height === r.height)) {
      pending = null;
      apply(r);
      return;
    }
    if (!pending || !same(pending)) pending = { ...r, since: now, first: pending?.first ?? now };
    clearTimeout(timer);
    const quiet = now - pending.since;
    const waited = now - pending.first;
    if (quiet >= 120 || waited >= 450) {
      pending = null;
      apply(r);
    } else {
      timer = window.setTimeout(update, Math.min(120 - quiet, 450 - waited) + 5);
    }
  };

  // Tapping into a note: remember where on screen the cursor goes, before the keyboard moves things.
  document.addEventListener(
    "touchend",
    (e) => {
      const t = e.changedTouches[0];
      if (!t || applied?.keyboard) return; // already typing: nothing is about to move
      if (!(e.target as Element | null)?.closest?.("[contenteditable=true]")) return;
      anchorY = t.clientY - (vv?.offsetTop ?? 0);
    },
    { passive: true },
  );

  // Where the status bar sits (iPhone Duo folded upright: on the side). Measuring it makes Safari
  // recalculate the layout, so it's done only when that can change — turning/folding the phone,
  // reopening the app, a window resize — never on every scroll or keystroke.
  const checkSideStatus = () => {
    // iPhone app with the native frame: iOS places the status bar and toolbars itself, the page only shows the note.
    const native = root.classList.contains("native-shell");
    const side = !native && sideStatusStrip(cssLength("env(safe-area-inset-top, 0px)", "paddingTop") ?? 0);
    if (root.classList.contains("side-status") !== side) root.classList.toggle("side-status", side);
    const controls = !native && (wantsSideControls() || root.dataset.sideControls === "force");
    if (root.classList.contains("side-controls") !== controls) root.classList.toggle("side-controls", controls);
    const outer = !native && duoDisplay() === "outer";
    if (root.classList.contains("duo-outer") !== outer) root.classList.toggle("duo-outer", outer);
  };

  vv?.addEventListener("resize", update);
  vv?.addEventListener("scroll", update);
  window.addEventListener("resize", () => {
    update();
    checkSideStatus();
  });
  // iOS reports the final size a little after rotating / folding: measure again shortly after.
  const settle = () => {
    update();
    checkSideStatus();
    setTimeout(checkSideStatus, 700);
    setTimeout(update, 250);
    setTimeout(update, 700);
    setTimeout(update, 1500);
  };
  window.addEventListener("orientationchange", settle);
  screen.orientation?.addEventListener?.("change", settle);
  window.addEventListener("pageshow", settle);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && settle());
  // Typing in / leaving a field: only the size is re-checked (cheap), not the status bar.
  const settleSize = () => {
    update();
    setTimeout(update, 250);
    setTimeout(update, 700);
  };
  document.addEventListener("focusin", settleSize);
  document.addEventListener("focusout", settleSize);
  // Safety net: re-check every second while visible (only writes when something changed).
  setInterval(() => document.visibilityState === "visible" && update(), 1000);
  update();
  checkSideStatus();
}

export type LayoutMode = "phone" | "tablet" | "wide";

/**
 * Which layout fits the screen, decided from the *width* and the device orientation (both reliable on
 * iOS; heights are not right after launching or rotating):
 *  - phone (one screen at a time): narrower than 600, or a touch screen held sideways narrower than 900
 *    (iPhone Duo folded and turned sideways — too small for two panels)
 *  - tablet (list + note): up to 1099 wide (iPhone Duo unfolded, iPad portrait, narrow window)
 *  - wide: the full three-column layout
 */
export function layoutMode(): LayoutMode {
  const w = window.innerWidth;
  const touch = matchMedia("(pointer: coarse)").matches;
  if (w < 600) return "phone";
  if (touch && !isPortrait() && w < 900) return "phone";
  // Touch screens never get the desktop layout (small mouse-sized targets): unfolded iPhone Duo / iPad wide.
  if (w < 1100 || touch) return "tablet";
  return "wide";
}

export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(layoutMode);
  useEffect(() => {
    const check = () => setMode(layoutMode());
    const late = () => {
      check();
      setTimeout(check, 300);
      setTimeout(check, 900);
    };
    window.addEventListener("resize", check);
    window.addEventListener("orientationchange", late);
    screen.orientation?.addEventListener?.("change", late);
    const t = setInterval(check, 1500);
    return () => {
      window.removeEventListener("resize", check);
      window.removeEventListener("orientationchange", late);
      screen.orientation?.removeEventListener?.("change", late);
      clearInterval(t);
    };
  }, []);
  return mode;
}

/**
 * iPhone app: the native frame reports the keyboard (it resizes the web view itself). The page only switches to its
 * keyboard layout and, once the smaller size is laid out, keeps the line being typed in view.
 */
export function setNativeKeyboard(open: boolean) {
  const root = document.documentElement;
  root.style.setProperty("--app-height", `${window.innerHeight}px`);
  if (root.classList.contains("keyboard-open") !== open) root.classList.toggle("keyboard-open", open);
  if (open) requestAnimationFrame(() => requestAnimationFrame(() => placeCaret(null)));
}
