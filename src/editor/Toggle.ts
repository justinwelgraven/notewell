/**
 * Toggle blocks (Notion-style): a summary line with an arrow; the content under it opens and closes.
 * TipTap's Details nodes; `persist` keeps the open/closed state in the note (so it syncs).
 * Inserted from the "/" menu or Insert → Toggle block; Markdown export / plain-text copy write the summary
 * line followed by the content (their default handling).
 */
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import type { Editor } from "@tiptap/core";

export const Toggles = [Details.configure({ persist: true, HTMLAttributes: { class: "toggle-block" } }), DetailsSummary, DetailsContent];

/** A new toggle starts open, so Enter after its summary line goes straight into the content. */
export function insertToggle(editor: Editor) {
  editor.chain().focus().setDetails().updateAttributes("details", { open: true }).run();
}
