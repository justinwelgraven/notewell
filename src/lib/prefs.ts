import { useSyncExternalStore } from "react";
import { isNativeIOS, isTauri } from "./storage";

export type Theme = "light" | "dark" | "system";
/** Accent colour (styles.css `[data-accent]`; "teal" = the logo's, the default). Per device. */
export type Accent = "teal" | "green" | "harbour" | "pine";
export const ACCENTS: { value: Accent; label: string; light: string; dark: string }[] = [
  { value: "teal", label: "Teal", light: "#0d7c78", dark: "#1a9a93" },
  { value: "green", label: "Green", light: "#2f7a4f", dark: "#3f9463" },
  { value: "harbour", label: "Harbour", light: "#2c6a85", dark: "#4384a2" },
  { value: "pine", label: "Pine", light: "#3a7a70", dark: "#4d9287" },
];

export interface Prefs {
  theme: Theme;
  accent: Accent;
  /** Copy plain text with WhatsApp-style formatting (*bold*, _italic_, ~strike~). */
  waCopy: boolean;
  /** Desktop: empty space on each side of a note, in pixels (for readability on wide windows). */
  noteMargin: number;
  /** Desktop: default text size in notes, in pixels (headings scale with it). */
  noteFontSize: number;
  /** Checklists: ticking an item moves it below the unticked ones; unticking puts it back (editor/CheckedToBottom.ts). */
  checkedToBottom: boolean;
  /** Desktop: the outline (headings) panel beside the note. */
  showOutline: boolean;
  /** Desktop: the sidebar (F9). */
  showSidebar: boolean;
  /** Desktop note list: headings like Today / Yesterday / Previous 7 days. */
  groupNotes: boolean;
  /** Note list: a small picture on each card. */
  showThumbs: boolean;
  /** Desktop: open the tabs from last time at the start. */
  reopenTabs: boolean;
}

export const NOTE_FONT = { min: 12, max: 24, default: 16 };

export const NOTE_MARGIN = { min: 16, max: 360, default: 56 };
export const MARGIN_PRESETS: [string, number][] = [
  ["Narrow", 24],
  ["Normal", 56],
  ["Wide", 140],
  ["Extra wide", 260],
];

const KEY = "notewell-prefs";
const DEFAULTS: Prefs = { theme: "system", accent: "teal", waCopy: true, noteMargin: NOTE_MARGIN.default, noteFontSize: NOTE_FONT.default, checkedToBottom: false, showOutline: false, showSidebar: true, groupNotes: true, showThumbs: true, reopenTabs: true };

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return DEFAULTS;
  }
}

let prefs = load();
const listeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

function notify() {
  applyTheme();
  applyNoteMargin();
  listeners.forEach((l) => l());
}

function applyNoteMargin() {
  const m = Math.min(NOTE_MARGIN.max, Math.max(NOTE_MARGIN.min, Number(prefs.noteMargin) || NOTE_MARGIN.default));
  document.documentElement.style.setProperty("--note-margin", `${m}px`);
  const f = Math.min(NOTE_FONT.max, Math.max(NOTE_FONT.min, Number(prefs.noteFontSize) || NOTE_FONT.default));
  document.documentElement.style.setProperty("--note-font-size", `${f}px`);
}

export function getPrefs(): Prefs {
  return prefs;
}

export function setPrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  notify();
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getPrefs,
  );
}

export function isDark(): boolean {
  return prefs.theme === "dark" || (prefs.theme === "system" && media.matches);
}

/** Sets the page theme and matches the native window title bar to it. */
let lastNativeTheme: string | null = null;
export function applyTheme() {
  const dark = isDark();
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.accent = prefs.accent;
  // iPhone app: WebKit has been seen keeping the note text in the old theme's colour after a switch (unreadable);
  // nudging the note's layer makes it repaint with the new colours.
  if (isNativeIOS) {
    requestAnimationFrame(() => {
      const els = document.querySelectorAll<HTMLElement>(".ep-scroll");
      els.forEach((el) => (el.style.opacity = "0.999"));
      requestAnimationFrame(() => els.forEach((el) => (el.style.opacity = "")));
    });
  }
  const native = `${prefs.theme}:${dark}`;
  // iPhone app: the status bar's clock / icons follow the app's light or dark look.
  if (isNativeIOS && native !== lastNativeTheme) {
    lastNativeTheme = native;
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("ios_set_theme", { dark, system: prefs.theme === "system" }))
      .catch(() => {});
  }
  if (isTauri && native !== lastNativeTheme) {
    lastNativeTheme = native;
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(prefs.theme === "system" ? null : dark ? "dark" : "light"))
      .then(async () => {
        if (/Windows/i.test(navigator.userAgent) && native === lastNativeTheme) {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("set_caption_colors", { dark });
        }
      })
      .catch(() => {});
  }
}

// Keep every window (main + quick note) in sync.
window.addEventListener("storage", (e) => {
  if (e.key === KEY) {
    prefs = load();
    notify();
  }
});
media.addEventListener("change", notify);
applyTheme();
applyNoteMargin();
