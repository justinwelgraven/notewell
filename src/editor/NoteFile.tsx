import { Node, mergeAttributes, type Editor, type JSONContent } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { addImageData, loadImage } from "../lib/images";
import { isTauri, saveBlob } from "../lib/storage";
import { isAudioFile, readAsDataUrl, sizeLabel } from "./NoteAudio";
import { canRecognizeText, recognizeText } from "../lib/recognize";

/**
 * A file attached to a note (PDF, Word, spreadsheet, zip, …). Stored and synced exactly like pictures
 * and audio (lib/images.ts: the note holds only an id). PDFs can be previewed inline, and their text is
 * kept in the node (attr `text`, first 20,000 characters) so search finds words inside them.
 * Open: desktop → the system's default app (Rust `attachment_file`); web → a new tab / the share sheet.
 */
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT = 20000;

export const NoteFile = Node.create({
  name: "noteFile",
  group: "block",
  atom: true,
  draggable: false,
  selectable: true,

  addAttributes() {
    return {
      id: { default: null },
      name: { default: "" },
      size: { default: 0 },
      mime: { default: "" },
      text: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-note-file]", getAttrs: (el) => ({ id: (el as HTMLElement).dataset.id, name: (el as HTMLElement).dataset.name }) }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-note-file": "", "data-id": HTMLAttributes.id, "data-name": HTMLAttributes.name })];
  },

  renderText({ node }) {
    return node.attrs.name || "file";
  },

  addNodeView() {
    return ReactNodeViewRenderer(NoteFileView);
  },
});

const isPdf = (name: string, mime: string) => mime === "application/pdf" || /\.pdf$/i.test(name);

/** Dropped / pasted / picked files that aren't pictures or audio (those have their own blocks). */
export function attachmentFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (const item of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = item instanceof File ? item : item.kind === "file" ? item.getAsFile() : null;
    if (f && !f.type.startsWith("image/") && !isAudioFile(f)) out.push(f);
  }
  return out;
}

/** Scanned PDFs: pages read with text recognition (it takes a second or two per page). */
const SCAN_PAGES = 20;

/** Text of a PDF (pdf.js, loaded only when a PDF is added). Empty when it has none (scans) or can't be read. */
async function pdfText(data: ArrayBuffer): Promise<string> {
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const worker = (await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const loading = pdfjs.getDocument({ data });
    const doc = await loading.promise;
    let text = "";
    for (let i = 1; i <= Math.min(doc.numPages, 60) && text.length < MAX_TEXT; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+/g, " ").trim() + "\n";
    }
    // A scan (pages that are only pictures): read the text in the first pages, where the device can.
    if (!text.trim() && canRecognizeText) {
      window.dispatchEvent(new CustomEvent("notewell:toast", { detail: "Reading the text in the scanned PDF…" }));
      for (let i = 1; i <= Math.min(doc.numPages, SCAN_PAGES) && text.length < MAX_TEXT; i++) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2.5, 2200 / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) break;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        text += (await recognizeText(canvas.toDataURL("image/jpeg", 0.9)).catch(() => "")) + "\n";
      }
    }
    void loading.destroy();
    return text.slice(0, MAX_TEXT).trim();
  } catch (e) {
    console.warn("Couldn't read the PDF's text", e);
    return "";
  }
}

/** Stores the files and inserts them at the cursor (or at `pos`). Too-large files are skipped with a message. */
export async function insertFiles(editor: Editor, files: File[], pos?: number) {
  const nodes = [];
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      window.dispatchEvent(new CustomEvent("notewell:toast", { detail: `“${f.name}” is ${sizeLabel(f.size)}: attachments can be up to 25 MB.` }));
      continue;
    }
    try {
      const id = await addImageData(await readAsDataUrl(f));
      const text = isPdf(f.name, f.type) ? await pdfText(await f.arrayBuffer()) : "";
      nodes.push({ type: "noteFile", attrs: { id, name: f.name, size: f.size, mime: f.type, text } });
    } catch (e) {
      console.warn("Couldn't attach file", e);
    }
  }
  if (!nodes.length || editor.isDestroyed) return;
  const content = [...nodes, { type: "paragraph" }];
  if (typeof pos === "number") editor.chain().focus().insertContentAt(pos, content).run();
  else editor.chain().focus().insertContent(content).run();
}

/** Text inside a note's attachments (PDF text, pictures, recordings), for search. Cached per note body. */
const textCache = new WeakMap<object, string>();
export function attachmentText(content: JSONContent | null | undefined): string {
  if (!content) return "";
  let t = textCache.get(content);
  if (t === undefined) {
    const parts: string[] = [];
    const walk = (n: JSONContent) => {
      // PDF text, text read from pictures, audio transcripts.
      if ((n.type === "noteFile" || n.type === "noteImage") && n.attrs?.text) parts.push(n.attrs.text);
      if (n.type === "noteAudio" && n.attrs?.transcript) parts.push(n.attrs.transcript);
      n.content?.forEach(walk);
    };
    walk(content);
    t = parts.join("\n");
    textCache.set(content, t);
  }
  return t;
}

const dataUrlBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob();

function NoteFileView({ node, editor, selected, deleteNode }: NodeViewProps) {
  const { id, name, size, mime } = node.attrs as { id: string | null; name: string; size: number; mime: string };
  const pdf = isPdf(name, mime);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "file").toUpperCase();

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const withData = async (fn: (dataUrl: string) => Promise<void>) => {
    if (!id || busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn(await loadImage(id));
    } catch (e) {
      console.warn(e);
      setError("This file isn't on this device yet (it downloads from Dropbox) — try again in a moment.");
    } finally {
      setBusy(false);
    }
  };
  const open = () =>
    withData(async (d) => {
      if (isTauri) {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("attachment_file", { name: name || "file", dataUrl: d, open: true });
      } else {
        const url = URL.createObjectURL(await dataUrlBlob(d));
        if (!window.open(url, "_blank")) await saveBlob(name || "file", await dataUrlBlob(d));
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    });
  const save = () =>
    withData(async (d) => {
      if (isTauri) {
        const { invoke } = await import("@tauri-apps/api/core");
        const path = await invoke<string>("attachment_file", { name: name || "file", dataUrl: d, open: false });
        const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
        await revealItemInDir(path).catch(() => {});
      } else await saveBlob(name || "file", await dataUrlBlob(d));
    });
  const togglePreview = () => {
    if (preview) return setPreview(null);
    void withData(async (d) => setPreview(URL.createObjectURL(new Blob([await dataUrlBlob(d)], { type: "application/pdf" }))));
  };

  return (
    <NodeViewWrapper className={`nf-wrap${selected ? " is-selected" : ""}`} contentEditable={false}>
      <div className="nf-row">
        <span className={`nf-badge${pdf ? " is-pdf" : ""}`}>{ext}</span>
        <div className="nf-info">
          <span className="nf-name" title={name}>{name || "File"}</span>
          <span className="nf-size">{size ? sizeLabel(size) : ""}{pdf && node.attrs.text ? " · searchable" : ""}</span>
        </div>
        <div className="nf-buttons">
          {pdf && (
            <button onClick={togglePreview} disabled={busy}>
              {preview ? "Hide" : "Preview"}
            </button>
          )}
          <button onClick={open} disabled={busy}>Open</button>
          <button onClick={save} disabled={busy} title={isTauri ? "Save to Downloads" : "Download"}>
            <Icon name="download" size={15} />
          </button>
        </div>
      </div>
      {error && <div className="nf-error">{error}</div>}
      {preview && <iframe className="nf-preview" src={preview} title={name} />}
      {editor.isEditable && (
        <div className="node-actions">
          <button title="Remove file" onClick={() => deleteNode()}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}
