import { Node, mergeAttributes, type Editor } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { addImageData, loadImage, onImageLoaderChange } from "../lib/images";
import { TRANSCRIBE_LANGS, canTranscribe, setTranscribeLang, transcribeAudio, transcribeLang } from "../lib/recognize";

/**
 * An audio clip in a note (MP3, WAV, M4A, …), played inline. Like pictures, the note only holds an
 * id: the file lives on the device and in Dropbox (lib/images.ts handles both), so notes stay small.
 */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export const NoteAudio = Node.create({
  name: "noteAudio",
  group: "block",
  atom: true,
  draggable: false,
  selectable: true,

  addAttributes() {
    return {
      id: { default: null },
      name: { default: "" },
      size: { default: 0 },
      /** Spoken text (iPhone app, "Transcribe"); null = none yet. Synced with the note and searchable. */
      transcript: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-note-audio]", getAttrs: (el) => ({ id: (el as HTMLElement).dataset.id, name: (el as HTMLElement).dataset.name }) }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-note-audio": "", "data-id": HTMLAttributes.id, "data-name": HTMLAttributes.name })];
  },

  renderText({ node }) {
    return node.attrs.name || "audio";
  },

  addNodeView() {
    return ReactNodeViewRenderer(NoteAudioView);
  },
});

export const isAudioFile = (f: File) => f.type.startsWith("audio/") || /\.(mp3|wav|aiff?|m4a|aac|ogg|flac)$/i.test(f.name);

export function audioFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (const item of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = item instanceof File ? item : item.kind === "file" ? item.getAsFile() : null;
    if (f && isAudioFile(f)) out.push(f);
  }
  return out;
}

export const readAsDataUrl = (f: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });

export const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Stores the clips and inserts them at the cursor (or at `pos`). Too-large files are skipped with a message. */
export async function insertAudio(editor: Editor, files: File[], pos?: number) {
  const nodes = [];
  for (const f of files) {
    if (f.size > MAX_AUDIO_BYTES) {
      window.dispatchEvent(
        new CustomEvent("notewell:toast", { detail: `“${f.name}” is ${sizeLabel(f.size)}: audio clips can be up to 25 MB (try an MP3).` }),
      );
      continue;
    }
    try {
      const id = await addImageData(await readAsDataUrl(f));
      nodes.push({ type: "noteAudio", attrs: { id, name: f.name, size: f.size } });
    } catch (e) {
      console.warn("Couldn't add audio", e);
    }
  }
  if (!nodes.length || editor.isDestroyed) return;
  const content = [...nodes, { type: "paragraph" }];
  if (typeof pos === "number") editor.chain().focus().insertContentAt(pos, content).run();
  else editor.chain().focus().insertContent(content).run();
}

function NoteAudioView({ node, editor, selected, deleteNode, updateAttributes }: NodeViewProps) {
  const { id, name, size, transcript } = node.attrs as { id: string | null; name: string; size: number; transcript: string | null };
  const [showText, setShowText] = useState(false);
  const [lang, setLang] = useState(transcribeLang);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const transcribe = () => {
    if (!src || busy) return;
    setBusy(true);
    setError(null);
    setTranscribeLang(lang);
    transcribeAudio(src, name, lang)
      .then((text) => {
        if (editor.isDestroyed) return;
        updateAttributes({ transcript: text });
        setShowText(true);
        if (!text) setError("No speech found in this clip.");
      })
      .catch((e) => setError(String((e as Error)?.message ?? e)))
      .finally(() => setBusy(false));
  };
  const copy = () => {
    if (!transcript) return;
    void navigator.clipboard.writeText(transcript).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  const [src, setSrc] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => onImageLoaderChange(() => setRetry((r) => r + 1)), []);
  useEffect(() => {
    if (!id) return;
    let live = true;
    setMissing(false);
    loadImage(id)
      .then((d) => live && setSrc(d))
      .catch(() => live && setMissing(true));
    return () => {
      live = false;
    };
  }, [id, retry]);

  return (
    <NodeViewWrapper className={`na-wrap${selected ? " is-selected" : ""}`} contentEditable={false}>
      <div className="na-head">
        <Icon name="audio" size={16} />
        <span className="na-name">{name || "Audio"}</span>
        {size ? <span className="na-size">{sizeLabel(size)}</span> : null}
      </div>
      {src ? (
        <audio className="na-player" controls preload="metadata" src={src} />
      ) : (
        <div className="na-missing">
          {missing ? "Audio not synced to this device yet" : "Loading audio…"}
          {missing && <button onClick={() => setRetry((r) => r + 1)}>Try again</button>}
        </div>
      )}
      {transcript ? (
        <div className="na-text">
          <button className="na-text-toggle" onClick={() => setShowText((v) => !v)} aria-expanded={showText}>
            <span className={`na-chev${showText ? " is-open" : ""}`}>›</span> Transcript
            {!showText && <span className="na-text-peek">{transcript}</span>}
          </button>
          {showText && (
            <>
              <div className="na-text-body">{transcript}</div>
              <div className="na-text-actions">
                <button onClick={copy}>{copied ? "Copied" : "Copy"}</button>
                {canTranscribe && editor.isEditable && src && (
                  <button onClick={transcribe} disabled={busy}>{busy ? "Transcribing…" : "Transcribe again"}</button>
                )}
              </div>
            </>
          )}
        </div>
      ) : canTranscribe && editor.isEditable && src ? (
        <div className="na-transcribe">
          <button onClick={transcribe} disabled={busy}>{busy ? "Transcribing…" : "Transcribe"}</button>
          <select value={lang} onChange={(e) => setLang(e.target.value)} disabled={busy} aria-label="Language">
            {TRANSCRIBE_LANGS.map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </select>
        </div>
      ) : null}
      {error && <div className="na-error">{error}</div>}
      {editor.isEditable && (
        <div className="node-actions">
          <button title="Remove audio" onClick={() => deleteNode()}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}
