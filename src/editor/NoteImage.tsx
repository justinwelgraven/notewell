import { Node, mergeAttributes, type Editor } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { addImage, loadImage, onImageLoaderChange } from "../lib/images";
import { canRecognizeText, recognizeText } from "../lib/recognize";
import { quietly } from "./quiet";
import { nodeAtSafe } from "./safeNode";

/** A picture in a note. Only the id is stored in the note; see lib/images.ts. */
export const NoteImage = Node.create({
  name: "noteImage",
  group: "block",
  atom: true,
  // Not draggable: on the desktop apps a draggable picture could get stuck "half-dragged", so a click
  // elsewhere didn't deselect it. Move pictures with cut & paste.
  draggable: false,
  selectable: true,

  addAttributes() {
    return {
      id: { default: null },
      /** "full" (fits the note width) or "small" (half width). */
      size: { default: "full" },
      /**
       * Text read from the picture (lib/recognize.ts), for search and "Copy text". null = not read yet (read when the
       * picture is shown on a device that can); "" = read, no text. Kept in the note, so it syncs to every device.
       */
      text: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-note-image]", getAttrs: (el) => ({ id: (el as HTMLElement).dataset.id }) }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-note-image": "", "data-id": HTMLAttributes.id })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(NoteImageView);
  },
});

/** Stores the pictures and inserts them at the cursor (or at `pos`). `texts[i]` = text already read (iPhone scans). */
export async function insertImages(editor: Editor, files: File[], pos?: number, texts?: (string | null | undefined)[]) {
  const nodes = [];
  for (const [i, f] of files.entries()) {
    try {
      const text = texts?.[i];
      nodes.push({ type: "noteImage", attrs: { id: await addImage(f), ...(typeof text === "string" ? { text } : {}) } });
    } catch (e) {
      console.warn("Couldn't add picture", e);
    }
  }
  if (!nodes.length || editor.isDestroyed) return;
  const content = [...nodes, { type: "paragraph" }];
  if (typeof pos === "number") editor.chain().focus().insertContentAt(pos, content).run();
  else editor.chain().focus().insertContent(content).run();
}

/** Pictures being read right now (by id), so two views of the same picture don't both read it. */
const reading = new Set<string>();

function NoteImageView({ node, editor, selected, deleteNode, updateAttributes, getPos }: NodeViewProps) {
  const id = node.attrs.id as string | null;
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

  // Read the text in the picture once (on a device that can), then keep it in the note.
  const text = node.attrs.text as string | null;
  const [reading_, setReading] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [ocrTry, setOcrTry] = useState(0);
  const [showText, setShowText] = useState(false);
  useEffect(() => {
    if (!src || text !== null || !id || !canRecognizeText || !editor.isEditable || reading.has(id)) return;
    reading.add(id);
    setReading(true);
    setOcrError(null);
    recognizeText(src)
      .then((found) => {
        if (editor.isDestroyed) return;
        const pos = getPos();
        const cur = nodeAtSafe(editor.state.doc, typeof pos === "number" ? pos : -1);
        if (!cur || cur.type.name !== "noteImage" || cur.attrs.id !== id || cur.attrs.text !== null) return;
        editor.view.dispatch(quietly(editor.state.tr.setNodeAttribute(pos as number, "text", found)));
      })
      .catch((e) => {
        console.warn("Couldn't read text in picture", e);
        setOcrError(String((e as Error)?.message ?? e) || "Unknown error");
      })
      .finally(() => {
        reading.delete(id);
        setReading(false);
      });
  }, [src, text, id, ocrTry]);
  /** Read the picture again (after an error, or when nothing was found). */
  const readAgain = () => {
    setOcrError(null);
    if (text === null) setOcrTry((n) => n + 1);
    else {
      const pos = getPos();
      if (typeof pos === "number") editor.view.dispatch(quietly(editor.state.tr.setNodeAttribute(pos, "text", null)));
    }
  };
  const [copied, setCopied] = useState(false);
  const copyText = () => {
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  const canShowText = !!text || (canRecognizeText && editor.isEditable && (reading_ || ocrError !== null || text === ""));

  const small = node.attrs.size === "small";
  return (
    <NodeViewWrapper className={`ni-wrap${selected ? " is-selected" : ""}${small ? " is-small" : ""}`}>
      {src ? (
        <img
          className="ni-img"
          src={src}
          alt=""
          draggable={false}
          // One click selects the picture (shows its buttons); a click anywhere else deselects it.
          onMouseDown={(e) => {
            if (e.button !== 0 || !editor.isEditable) return;
            e.preventDefault();
            const pos = getPos();
            if (typeof pos === "number") editor.chain().focus().setNodeSelection(pos).run();
          }}
        />
      ) : (
        <div className="ni-placeholder">
          <Icon name="image" size={22} />
          <span>{missing ? "Picture not synced to this device yet" : "Loading picture…"}</span>
          {missing && (
            <button onClick={() => setRetry((r) => r + 1)} contentEditable={false}>
              Try again
            </button>
          )}
        </div>
      )}
      {editor.isEditable && (
        <div className="node-actions" contentEditable={false}>
          {canShowText ? (
            <button
              className={`ni-text-btn${showText ? " is-on" : ""}${ocrError ? " is-error" : ""}`}
              title={text ? "Text in this picture" : reading_ ? "Reading the text…" : ocrError ? "Couldn't read the text" : "No text found"}
              onClick={() => setShowText((v) => !v)}
            >
              {reading_ ? "Reading…" : ocrError ? "Text !" : "Text"}
            </button>
          ) : null}
          <button title={small ? "Full width" : "Smaller"} onClick={() => updateAttributes({ size: small ? "full" : "small" })}>
            <Icon name={small ? "expand" : "collapse"} size={14} />
          </button>
          <button title="Remove picture" onClick={() => deleteNode()}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
      {showText && canShowText && (
        <div className="ni-text" contentEditable={false}>
          {text ? (
            <div className="ni-text-body">{text}</div>
          ) : (
            <div className="ni-text-note">
              {reading_ ? "Reading the text in this picture…" : ocrError ? `Couldn't read the text: ${ocrError}` : "No text found in this picture."}
            </div>
          )}
          <div className="ni-text-actions">
            {text && <button onClick={copyText}>{copied ? "Copied" : "Copy text"}</button>}
            {canRecognizeText && editor.isEditable && !reading_ && <button onClick={readAgain}>Read again</button>}
            <button onClick={() => setShowText(false)}>Close</button>
          </div>
        </div>
      )}
    </NodeViewWrapper>
  );
}
