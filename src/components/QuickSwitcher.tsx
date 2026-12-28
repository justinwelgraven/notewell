import { useEffect, useMemo, useRef, useState } from "react";
import type { Note, Notebook } from "../types";
import { Icon } from "./Icon";

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

function relTime(ms: number): string {
  const d = Date.now() - ms;
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

interface Props {
  notes: Note[];
  notebooks: Notebook[];
  /** Left out of the recent notes (it's open already). */
  currentId: string | null;
  onOpen: (id: string) => void;
  onClose: () => void;
}

/** Ctrl/⌘+O: jump to a note by typing part of its title. */
export default function QuickSwitcher(p: Props) {
  return (
    <div className="modal-backdrop qs-backdrop" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal qs" role="dialog" aria-label="Go to note">
        <NotePicker {...p} />
      </div>
    </div>
  );
}

/** The search field and list (also in an empty tab, NewTab.tsx). Nothing typed = most recently edited notes. */
export function NotePicker({
  notes,
  notebooks,
  currentId,
  onOpen,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const live = notes.filter((n) => n.trashedAt === null);
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [...live].sort((a, b) => b.updatedAt - a.updatedAt).filter((n) => n.id !== currentId).slice(0, 12);
    const scored: { n: Note; score: number }[] = [];
    for (const n of live) {
      const t = fold(n.title.trim() || "Untitled");
      if (!words.every((w) => t.includes(w))) continue;
      const score = (t.startsWith(words[0]) ? 2 : 0) + (new RegExp(`(^|\\W)${words[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t) ? 1 : 0);
      scored.push({ n, score });
    }
    return scored.sort((a, b) => b.score - a.score || b.n.updatedAt - a.n.updatedAt).slice(0, 30).map((s) => s.n);
  }, [notes, query, currentId]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(".qs-item.is-active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const nbName = (id: string) => notebooks.find((b) => b.id === id)?.name ?? "";

  return (
    <>
      <div className="qs-search">
        <Icon name="search" size={16} />
        <input
          autoFocus
          className="qs-input"
          placeholder="Go to note…"
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (results[active]) onOpen(results[active].id);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
            // App shortcuts (Ctrl+W, Ctrl+Tab, …) still work from the field.
            if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
          }}
        />
      </div>
      <div className="qs-list" ref={listRef}>
        {!query.trim() && results.length > 0 && <div className="qs-head">Recently edited</div>}
        {results.map((n, i) => (
          <button
            key={n.id}
            className={`qs-item${i === active ? " is-active" : ""}`}
            onMouseMove={() => setActive(i)}
            onClick={() => onOpen(n.id)}
          >
            <span className="qs-title">{n.title.trim() || "Untitled"}</span>
            <span className="qs-meta">
              {nbName(n.notebookId)} · {relTime(n.updatedAt)}
            </span>
          </button>
        ))}
        {results.length === 0 && <div className="qs-empty">No note with that title</div>}
      </div>
    </>
  );
}
