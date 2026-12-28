/**
 * Desktop: notes open in tabs above the note (components/TabBar.tsx).
 * The active tab is always the selected note. Picking a note elsewhere (list, link, quick switcher) shows it in the
 * active tab, or goes to its tab when it already has one; only `openInTab` adds a tab.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Note } from "../types";
import { getPrefs } from "../lib/prefs";
import { layoutMode } from "../lib/viewport";
import { closeTab, followSelection } from "../lib/tabs";

const KEY = "notewell-tabs";

/** The tabs from last time (Settings → General → Reopen tabs), only in the desktop layout. */
export function savedTabs(): { ids: string[]; active: string | null } {
  if (!getPrefs().reopenTabs || layoutMode() !== "wide") return { ids: [], active: null };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as { ids: string[]; active: string | null } | null;
    return s && Array.isArray(s.ids) ? s : { ids: [], active: null };
  } catch {
    return { ids: [], active: null };
  }
}

export function useTabs(notes: Note[] | undefined, selectedId: string | null, select: (id: string) => void) {
  const [ids, setIds] = useState<string[]>(() => savedTabs().ids);
  const previous = useRef(selectedId);
  const asNew = useRef(false);

  useLayoutEffect(() => {
    const from = previous.current;
    const add = asNew.current;
    asNew.current = false;
    if (!selectedId) return;
    previous.current = selectedId;
    setIds((t) => followSelection(t, from, selectedId, add));
  }, [selectedId]);

  // Notes that are gone or in the Trash leave the tabs (a trashed note you're looking at stays until you leave it).
  const tabs = useMemo(() => {
    if (!notes) return [];
    const byId = new Map(notes.map((n) => [n.id, n]));
    return ids.map((id) => byId.get(id)).filter((n): n is Note => !!n && (n.trashedAt === null || n.id === selectedId));
  }, [notes, ids, selectedId]);
  useEffect(() => {
    if (!notes) return;
    if (tabs.length !== ids.length) setIds(tabs.map((n) => n.id));
    else localStorage.setItem(KEY, JSON.stringify({ ids, active: selectedId }));
  }, [tabs.length, ids, selectedId, !!notes]);

  const openInTab = useCallback(
    (id: string) => {
      if (id === previous.current) return;
      asNew.current = true;
      select(id);
    },
    [select],
  );
  const close = (id: string) => {
    const r = closeTab(tabs.map((n) => n.id), selectedId, id);
    setIds(r.ids);
    if (r.active && r.active !== selectedId) select(r.active);
  };
  /** Ctrl+Tab: the next tab (−1 = the previous one). */
  const step = (by: number) => {
    const i = tabs.findIndex((n) => n.id === selectedId);
    if (tabs.length > 1) select(tabs[(i + by + tabs.length) % tabs.length].id);
  };
  /** The next note selected (e.g. one about to be created) gets a new tab. */
  const nextInNewTab = () => void (asNew.current = true);
  return { tabs, nextInNewTab, openInTab, close, step, reorder: setIds };
}
