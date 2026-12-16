/**
 * Text recognition on the device itself (no service, works offline):
 * - text in pictures (OCR): iPhone app + Mac app = Apple Vision, Windows app = Windows.Media.Ocr. The web app can't,
 *   but the text is stored in the note (`noteImage` attr `text`), so it syncs and is searchable everywhere.
 * - transcripts of audio clips: iPhone app only (Apple Speech, on-device), stored in `noteAudio` attr `transcript`.
 * - readable copies of web pages (Save to Notewell): the page is fetched natively (desktop: Rust, iPhone: Swift; the
 *   web app is blocked by CORS) and cleaned up with Mozilla's Readability (Firefox Reader View).
 */
import { invoke } from "@tauri-apps/api/core";
import { isNativeIOS, isTauri } from "./storage";

/** Can this device read text in pictures? */
export const canRecognizeText = isTauri || isNativeIOS;
/** Can this device transcribe audio? */
export const canTranscribe = isNativeIOS;
/** Can this device fetch a whole web page (no CORS)? */
export const canFetchPages = isTauri || isNativeIOS;

// One recognition at a time: they're heavy, and a note with 20 pictures shouldn't start 20 at once.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

/** The text in a picture (data URL), lines joined by "\n"; "" when there is none. Rejects when it can't be read. */
export function recognizeText(dataUrl: string): Promise<string> {
  if (!canRecognizeText) return Promise.reject(new Error("Text recognition isn't available here"));
  return serial(async () => {
    const text = isNativeIOS
      ? (await invoke<{ text: string }>("plugin:notewell-native|ocr", { data: dataUrl })).text
      : await invoke<string>("ocr_image", { dataUrl });
    return tidy(text);
  });
}

/** Spoken text in an audio clip (data URL). `lang` = "en-US", "nl-NL", … */
export function transcribeAudio(dataUrl: string, name: string, lang: string): Promise<string> {
  if (!canTranscribe) return Promise.reject(new Error("Transcribing needs the iPhone app"));
  return serial(async () => {
    const r = await invoke<{ text: string }>("plugin:notewell-native|transcribe", { data: dataUrl, name, lang });
    return r.text.trim();
  });
}

/** Whitespace tidied, at most 20k characters (like PDF text). */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 20000);
}

/** The page's HTML, fetched natively. */
export async function fetchHtml(url: string): Promise<{ url: string; html: string }> {
  if (isNativeIOS) {
    const r = await invoke<{ url: string; html: string }>("plugin:notewell-native|webpage", { url });
    return r;
  }
  if (isTauri) {
    const r = await invoke<{ final_url: string; html: string }>("fetch_page", { url });
    return { url: r.final_url, html: r.html };
  }
  throw new Error("Fetching pages needs the desktop or iPhone app");
}

/** Transcript languages offered (the last one used is remembered per device). */
export const TRANSCRIBE_LANGS = [
  { id: "en-US", label: "English" },
  { id: "nl-NL", label: "Nederlands" },
];
const LANG_KEY = "notewell-transcribe-lang";
export function transcribeLang(): string {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v && TRANSCRIBE_LANGS.some((l) => l.id === v)) return v;
  } catch {
    /* ignore */
  }
  return navigator.language?.toLowerCase().startsWith("nl") ? "nl-NL" : "en-US";
}
export function setTranscribeLang(id: string) {
  try {
    localStorage.setItem(LANG_KEY, id);
  } catch {
    /* ignore */
  }
}
