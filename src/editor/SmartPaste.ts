import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { isUrl, parseEmbed } from "../lib/embeds";
import { imageFiles } from "../lib/images";
import { insertImages } from "./NoteImage";
import { audioFiles, insertAudio } from "./NoteAudio";
import { attachmentFiles, insertFiles } from "./NoteFile";

/** Inserts a URL as a player (YouTube/Spotify) or a link preview card. */
export function insertUrlBlock(editor: Editor, url: string) {
  const embed = parseEmbed(url);
  const node = embed
    ? { type: "embed", attrs: { provider: embed.provider, url, src: embed.src, height: embed.height, thumb: embed.thumb } }
    : { type: "linkPreview", attrs: { url, status: "loading" } };
  editor.chain().focus().insertContent([node, { type: "paragraph" }]).run();
}

/** Turns a card/player back into a normal text link. */
export function replaceWithLink(editor: Editor, pos: number | undefined, size: number, url: string) {
  if (typeof pos !== "number") return;
  editor
    .chain()
    .focus()
    .insertContentAt(
      { from: pos, to: pos + size },
      { type: "paragraph", content: [{ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }] },
    )
    .run();
}

/**
 * Pasting a bare URL:
 *  - with text selected → links the selection
 *  - YouTube / Spotify → embedded player
 *  - anything else → link preview card
 * Hold Shift while pasting (Ctrl+Shift+V) to paste plain text instead.
 */
export const SmartPaste = Extension.create({
  name: "smartPaste",
  priority: 1000,

  addProseMirrorPlugins() {
    const editor = this.editor;
    let shiftHeld = false;
    return [
      new Plugin({
        key: new PluginKey("smartPaste"),
        props: {
          handleKeyDown(_view, event) {
            shiftHeld = event.shiftKey;
            return false;
          },
          handlePaste(view, event) {
            // Pictures (screenshots, photos copied from another app) become note images.
            const pics = imageFiles(event.clipboardData?.items);
            if (pics.length && !editor.isActive("codeBlock")) {
              void insertImages(editor, pics);
              return true;
            }
            const clips = audioFiles(event.clipboardData?.items);
            if (clips.length && !editor.isActive("codeBlock")) {
              void insertAudio(editor, clips);
              return true;
            }
            const docs = attachmentFiles(event.clipboardData?.items);
            if (docs.length && !editor.isActive("codeBlock")) {
              void insertFiles(editor, docs);
              return true;
            }
            const text = event.clipboardData?.getData("text/plain")?.trim();
            if (!text || !isUrl(text) || shiftHeld) return false;
            if (editor.isActive("codeBlock")) return false;
            if (!view.state.selection.empty) {
              editor.chain().focus().setLink({ href: text }).run();
              return true;
            }
            insertUrlBlock(editor, text);
            return true;
          },
          handleDrop(view, event) {
            const pics = imageFiles((event as DragEvent).dataTransfer?.files);
            const clips = audioFiles((event as DragEvent).dataTransfer?.files);
            const docs = attachmentFiles((event as DragEvent).dataTransfer?.files);
            if (!pics.length && !clips.length && !docs.length) return false;
            event.preventDefault();
            const at = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
            // Insert between blocks: at the end of the block that was dropped on.
            const $pos = at ? view.state.doc.resolve(at.pos) : null;
            const pos = $pos && $pos.depth > 0 ? $pos.after(1) : undefined;
            if (pics.length) void insertImages(editor, pics, pos);
            if (clips.length) void insertAudio(editor, clips, pos);
            if (docs.length) void insertFiles(editor, docs, pos);
            return true;
          },
        },
      }),
    ];
  },
});
