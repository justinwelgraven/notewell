import type { Transaction } from "@tiptap/pm/state";

/**
 * A change the device made by itself (text read from a picture, a page's card filled in), not an edit: it is saved
 * and synced, but the note keeps its place in the list ("edited" time + 1 ms, like star / pin) and it isn't an undo step.
 */
export const QUIET = "notewell:quiet";

export function quietly(tr: Transaction): Transaction {
  return tr.setMeta(QUIET, true).setMeta("addToHistory", false);
}
