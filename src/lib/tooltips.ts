/**
 * Desktop tooltips for every button with a `title`. The browser's own tooltip appears only after a long
 * pause, and the Mac app's web view (WKWebView) never shows it at all. So on devices with a mouse, the
 * title moves to `data-tip` the first time the pointer is over an element, and this shows it quickly —
 * with a shortcut written at the end in parentheses ("Bold (Ctrl+B)") drawn as a key label.
 */

const SHORTCUT = /^(.*\S)\s+\(((?:Ctrl|Shift|Alt|Tab|Esc|Enter|F\d+|[⌘⇧⌥⌃↩])[^()]*)\)$/;

export function installTooltips() {
  if (!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
  const tip = document.createElement("div");
  tip.className = "app-tooltip";
  tip.setAttribute("role", "tooltip");
  document.body.appendChild(tip);

  let target: HTMLElement | null = null;
  let timer = 0;
  let lastHidden = 0;
  let mx = 0;
  let my = 0;

  /** The element with a tooltip under the pointer (its title moved to data-tip). */
  const tipElementAt = (start: Element | null): HTMLElement | null => {
    const el = start?.closest?.("[title], [data-tip]") as HTMLElement | null;
    if (!el || el.closest(".note-body")) return null; // not for things inside the note text
    const title = el.getAttribute("title");
    if (title) {
      // Keep an accessible name for icon-only buttons, then take over from the browser's tooltip.
      if (!el.getAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", title.replace(SHORTCUT, "$1"));
      el.dataset.tip = title;
      el.removeAttribute("title");
    }
    return el;
  };

  const hide = () => {
    clearTimeout(timer);
    if (tip.classList.contains("is-shown")) lastHidden = performance.now();
    tip.classList.remove("is-shown");
    target = null;
  };

  const show = (el: HTMLElement) => {
    if (target !== el) return;
    // The toolbar re-renders its buttons as you type: the one under the pointer may be a new element now.
    if (!el.isConnected) {
      const now = tipElementAt(document.elementFromPoint(mx, my));
      if (!now) return;
      el = target = now;
    }
    const text = el.dataset.tip ?? "";
    if (!text) return;
    tip.textContent = "";
    const m = text.match(SHORTCUT);
    const label = document.createElement("span");
    label.textContent = m ? m[1] : text;
    tip.appendChild(label);
    if (m) {
      const k = document.createElement("kbd");
      k.textContent = m[2];
      tip.appendChild(k);
    }
    tip.classList.add("is-shown");
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 4) top = r.top - h - 6;
    const left = Math.max(4, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 4));
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };

  document.addEventListener(
    "mouseover",
    (e) => {
      mx = (e as MouseEvent).clientX;
      my = (e as MouseEvent).clientY;
      const el = tipElementAt(e.target as Element | null);
      // Same button, or a re-rendered copy of it (the toolbar rebuilds its buttons as the editor
      // updates): keep the tooltip — or its countdown — going.
      if (el && target && (el === target || el.dataset.tip === target.dataset.tip)) {
        target = el;
        return;
      }
      hide();
      if (!el) return;
      target = el;
      // Moving from one button to the next while a tooltip was just showing: show at once.
      const delay = performance.now() - lastHidden < 400 ? 0 : 450;
      timer = window.setTimeout(() => target && show(target), delay);
    },
    true,
  );
  document.addEventListener("mousemove", (e) => ((mx = e.clientX), (my = e.clientY)), { passive: true, capture: true });
  document.addEventListener("mousedown", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("scroll", hide, true);
  window.addEventListener("blur", hide);
}
