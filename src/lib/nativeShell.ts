/**
 * iPhone app: the native SwiftUI frame (src-tauri/native-ios) shows the sidebar, the note list, search and the
 * toolbars with Apple's own components; the page only shows the open note. The page stays in charge of the data:
 * it sends what the frame shows (`pushNative`) and gets every tap back as an action (`startNative`).
 */
import { isNativeIOS } from "./storage";

export interface NativeRow {
  id: string;
  title: string;
  snippet: string;
  meta: string;
  pinned: boolean;
  starred: boolean;
  thumb: string | null;
  group: string;
}

export interface NativePlace {
  /** "all" · "starred" · "reminders" · "trash" · "nb:<id>" · "tag:<tag>" · "tool:review" · "tool:references" */
  id: string;
  name: string;
  /** SF Symbol name */
  icon: string;
  count: number;
  section: string;
}

export interface NativeUpdate {
  rows?: NativeRow[];
  places?: NativePlace[];
  place?: string;
  listTitle?: string;
  /** "" = nothing selected */
  selected?: string;
  /** Show the note (iPhone: go to the note screen), e.g. after "New note". */
  open?: boolean;
  note?: { id: string; title: string; starred: boolean; pinned: boolean; trashed: boolean; tags: string[] };
  clearNote?: boolean;
  status?: string;
  /** Notewell's theme setting: "system" | "light" | "dark" */
  theme?: string;
  accent?: string;
  /** Where the cursor is, for the native keyboard bar's menus (checkmarks, undo/redo enabled). */
  format?: NativeFormat;
  /** For the native Settings screen. */
  settings?: { checkedToBottom: boolean; waCopy: boolean; sync: string; dropbox: boolean; build: string };
  /** Open the list's search field; `at` makes each request unique (pushNative skips repeats). */
  focusSearch?: boolean;
  at?: number;
  /** A notice for the native banner; empty text hides it. */
  toast?: { text: string; action: string; key: number };
  /** Show the note list (the widget's "Notewell" tile). */
  showList?: boolean;
  /** Upcoming reminders, for the iPhone's own notifications (all of them; replaces the earlier list). */
  reminders?: UpcomingReminder[];
  /** Data for the "Latest notes" widget (JSON). */
  widgetJson?: string;
}

export interface UpcomingReminder {
  id: string;
  title: string;
  /** ms since 1970 */
  at: number;
}

export interface NativeFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  highlight: boolean;
  task: boolean;
  bullet: boolean;
  ordered: boolean;
  inList: boolean;
  canUndo: boolean;
  canRedo: boolean;
  heading: number;
  color: boolean;
  /** The cursor is in the note's text (not the title or a tag field): the bar's buttons work only there. */
  editing: boolean;
}

export type NativeAction = { type: string; id?: string; text?: string; kind?: string };

/** For Settings → bottom: "on", "not the iPhone app", or why the frame didn't start. */
export let nativeStatus = "not the iPhone app";

/** Starts the native frame; resolves true when it's showing (false: old app build without it, or not the iPhone app). */
/** Links (notewell://…) that opened the app before the page started the frame; handed over by `start`. */
export let startLinks: string[] = [];

export async function startNative(onAction: (a: NativeAction) => void): Promise<boolean> {
  if (!isNativeIOS) return false;
  nativeStatus = "starting…";
  try {
    const { invoke, addPluginListener } = await import("@tauri-apps/api/core");
    await addPluginListener<NativeAction>("notewell-native", "action", (a) => onAction(a));
    const started = await invoke<{ links?: string }>("plugin:notewell-native|start");
    startLinks = (started?.links ?? "").split("\n").filter(Boolean);
    nativeStatus = "on";
    return true;
  } catch (e) {
    nativeStatus = "failed: " + (e instanceof Error ? e.message : String(e));
    console.warn("Native frame not available", e);
    return false;
  }
}

/** Last update sent per kind (the list from App, the keyboard state from the editor), so neither resends the other. */
const lastSent = new Map<string, string>();
/** Sends what changed to the native frame (identical updates are skipped). */
export function pushNative(update: NativeUpdate) {
  const kind = Object.keys(update).sort().join(",");
  const key = JSON.stringify(update);
  if (lastSent.get(kind) === key) return;
  lastSent.set(kind, key);
  import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("plugin:notewell-native|update", update as Record<string, unknown>))
    .catch((e) => console.warn("Native update failed", e));
}

/** The system share sheet with the note as text. */
export async function shareNative(title: string, text: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("plugin:notewell-native|share", { title, text });
}

/** A light haptic tap in the iPhone app (no-op elsewhere). */
export function hapticNative(style: "light" | "selection" | "success" = "light") {
  if (!document.documentElement.classList.contains("native-shell")) return;
  import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("plugin:notewell-native|haptic", { style }))
    .catch(() => {});
}

/**
 * Note text follows iOS's text size (Settings → Display → Text Size): WebKit sizes `-apple-system-body` by it
 * (17 px at the default size), so the ratio scales the note body (styles.css, --dyn-scale). Re-read when the app
 * comes back, since the setting may have changed meanwhile.
 */
export function applyDynamicType() {
  const read = () => {
    const probe = document.createElement("span");
    probe.style.font = "-apple-system-body";
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    probe.textContent = "x";
    document.body.appendChild(probe);
    const px = parseFloat(getComputedStyle(probe).fontSize) || 17;
    probe.remove();
    const scale = Math.min(1.6, Math.max(0.8, px / 17));
    document.documentElement.style.setProperty("--dyn-scale", scale.toFixed(3));
  };
  read();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") read();
  });
}
