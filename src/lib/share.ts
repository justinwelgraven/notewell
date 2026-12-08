/**
 * Sharing one note: as text (share sheet / copy / email) or as a stand-alone web page (.html with its
 * pictures inside, opens in any browser, can be mailed or put anywhere). Nothing is uploaded.
 */
import type { Editor } from "@tiptap/core";
import { sliceToText } from "../editor/clipboardText";
import { loadImage } from "./images";
import { getPrefs } from "./prefs";
import { saveFile } from "./storage";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The note as plain text: title, then the body with bullets/checkboxes kept. */
export function noteText(editor: Editor, title: string): string {
  const body = sliceToText(editor.state.doc.slice(0), getPrefs().waCopy);
  const t = title.trim();
  return t ? `${t}\n\n${body}` : body;
}

export const shareSheetAvailable = () => typeof navigator !== "undefined" && typeof navigator.share === "function";

/** iPhone / Mac share sheet with the note's text. */
export async function shareNoteText(editor: Editor, title: string): Promise<void> {
  try {
    await navigator.share({ title: title.trim() || "Note", text: noteText(editor, title) });
  } catch {
    /* cancelled */
  }
}

/** Copies the note (title + text) for pasting anywhere. */
export async function copyNoteText(editor: Editor, title: string): Promise<void> {
  await navigator.clipboard.writeText(noteText(editor, title));
}

/** Opens a new email with the note as its text (long notes are cut: mail links have a size limit). */
export function emailNote(editor: Editor, title: string): void {
  let body = sliceToText(editor.state.doc.slice(0), false);
  if (body.length > 1800) body = body.slice(0, 1800) + "\n…";
  location.href = `mailto:?subject=${encodeURIComponent(title.trim() || "Note")}&body=${encodeURIComponent(body)}`;
}

const PAGE_CSS = `
body{font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif;color:#1f2328;background:#fff;margin:0}
main{max-width:720px;margin:0 auto;padding:48px 24px 80px}
h1.title{font-size:2em;margin:0 0 4px}.meta{color:#6b7280;font-size:13px;margin-bottom:28px}
img{max-width:100%;height:auto;border-radius:8px}a{color:#0f8a86}
blockquote{border-left:3px solid #d0d7de;margin:0;padding-left:14px;color:#57606a}
pre{background:#f6f8fa;padding:12px;border-radius:8px;overflow:auto}code{background:#f6f8fa;padding:1px 4px;border-radius:4px}
table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:6px 10px}th{background:#f6f8fa}
ul[data-type=taskList]{list-style:none;padding-left:4px}ul[data-type=taskList] li{display:flex;gap:8px}
ul[data-type=taskList] li>label{flex-shrink:0}ul[data-type=taskList] li>div>p{margin:0}
.card{display:block;border:1px solid #d0d7de;border-radius:10px;padding:10px 14px;margin:12px 0;text-decoration:none;color:inherit}
.card b{display:block}.card span{color:#6b7280;font-size:13px}
.date{background:#e7f8f1;color:#0f8a86;border-radius:5px;padding:0 6px;white-space:nowrap}
.file{color:#6b7280;font-style:italic}
@media (prefers-color-scheme:dark){body{background:#16181b;color:#e6e6e6}.meta,.card span,.file{color:#9aa0a6}pre,code,th{background:#24272b}.card,td,th{border-color:#3a3f45}}
`;

/** Builds the stand-alone page: the editor's HTML with pictures put inside and cards turned into links. */
async function noteHtml(editor: Editor, title: string, updatedAt: number): Promise<string> {
  const doc = new DOMParser().parseFromString(`<main>${editor.getHTML()}</main>`, "text/html");
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("div[data-note-image]"))) {
    const img = doc.createElement("img");
    img.alt = "";
    try {
      img.src = await loadImage(el.dataset.id ?? "");
      el.replaceWith(img);
    } catch {
      el.remove();
    }
  }
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("div[data-link-preview], div[data-embed]"))) {
    const href = el.querySelector("a")?.getAttribute("href") ?? el.getAttribute("url") ?? "";
    const a = doc.createElement("a");
    a.className = "card";
    a.href = href;
    const b = doc.createElement("b");
    b.textContent = el.textContent?.trim() || href;
    const s = doc.createElement("span");
    s.textContent = href;
    a.append(b, s);
    el.replaceWith(a);
  }
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("div[data-note-audio], div[data-note-file]"))) {
    const p = doc.createElement("p");
    p.className = "file";
    p.textContent = `(${el.hasAttribute("data-note-audio") ? "audio" : "file"}: ${el.dataset.name || "attachment"} — not included)`;
    el.replaceWith(p);
  }
  doc.querySelectorAll("time[data-date-chip]").forEach((el) => (el.className = "date"));
  doc.querySelectorAll("input[type=checkbox]").forEach((el) => el.setAttribute("disabled", ""));
  const name = title.trim() || "Note";
  const meta = `Shared from Notewell · last edited ${new Date(updatedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}`;
  const main = doc.querySelector("main")!;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(name)}</title><style>${PAGE_CSS}</style></head>
<body><main><h1 class="title">${esc(name)}</h1><div class="meta">${esc(meta)}</div>${main.innerHTML}</main></body></html>`;
}

/** Saves the note as a web page: desktop → Downloads (shown in Explorer/Finder); phone → share sheet. */
export async function saveNotePage(editor: Editor, title: string, updatedAt: number): Promise<void> {
  const html = await noteHtml(editor, title, updatedAt);
  const file = (title.trim() || "Note").replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80).trim() || "Note";
  await saveFile(`${file}.html`, html, "text/html");
}
