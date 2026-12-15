import type { Node as PMNode } from "@tiptap/pm/model";

/**
 * `doc.nodeAt(pos)` for a position remembered from an earlier state (a hovered block, a widget, a step): the note may
 * have become shorter since (an item deleted, a sync, ticked items moving), and ProseMirror throws "Position … outside
 * of fragment" for a position past the end — that crashed the note (2026-12-15). Here it's just "nothing there".
 */
export function nodeAtSafe(doc: PMNode, pos: number | null | undefined): PMNode | null {
  if (typeof pos !== "number" || !Number.isInteger(pos) || pos < 0 || pos > doc.content.size) return null;
  return doc.nodeAt(pos);
}
