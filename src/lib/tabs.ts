/** Pure rules for note tabs (app/useTabs.ts). */

/** The tabs after another note was selected: its own tab if it has one, else in place of the active tab (or a new one). */
export function followSelection(ids: string[], from: string | null, to: string, asNew: boolean): string[] {
  if (ids.includes(to)) return ids;
  const i = from ? ids.indexOf(from) : -1;
  if (i < 0) return [...ids, to];
  const next = [...ids];
  next.splice(asNew ? i + 1 : i, asNew ? 0 : 1, to);
  return next;
}

/** Closing a tab; closing the active one goes to its right neighbour (else the left). The last tab stays. */
export function closeTab(ids: string[], active: string | null, id: string): { ids: string[]; active: string | null } {
  const i = ids.indexOf(id);
  if (i < 0 || ids.length < 2) return { ids, active };
  const next = ids.filter((x) => x !== id);
  return { ids: next, active: id === active ? (next[i] ?? next[i - 1]) : active };
}

/** Moves a tab to another place. */
export function moveTab(ids: string[], id: string, to: number): string[] {
  const next = ids.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}
