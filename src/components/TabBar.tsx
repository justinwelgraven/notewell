import { useEffect, useRef } from "react";
import type { Note } from "../types";
import { kbd } from "../lib/keys";
import { moveTab } from "../lib/tabs";
import { Icon } from "./Icon";

interface Props {
  tabs: Note[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onReorder: (ids: string[]) => void;
  /** "+": a new note in a tab of its own. */
  onNew: () => void;
  onOpenWindow: (id: string) => void;
}

/** Desktop: the open notes as tabs above the note. Middle-click closes, dragging reorders (pointer events only). */
export default function TabBar({ tabs, activeId, onSelect, onClose, onReorder, onNew, onOpenWindow }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number } | null>(null);
  useEffect(() => {
    bar.current?.querySelector(".tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, tabs.length]);

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || Math.abs(e.clientX - d.x) < 6) return;
    const ids = tabs.map((t) => t.id);
    const from = ids.indexOf(d.id);
    // Past the middle of a neighbour: trade places with it.
    for (const to of [from - 1, from + 1]) {
      const r = ids[to] && bar.current?.querySelector(`[data-tab="${ids[to]}"]`)?.getBoundingClientRect();
      if (!r) continue;
      const mid = r.left + r.width / 2;
      if (to < from ? e.clientX < mid : e.clientX > mid) {
        d.x = e.clientX;
        return onReorder(moveTab(ids, d.id, to));
      }
    }
  };

  return (
    <div className="tabbar" onPointerMove={onMove} onPointerUp={() => (drag.current = null)} onPointerLeave={() => (drag.current = null)}>
      <div className="tabbar-scroll" role="tablist" aria-label="Open notes" ref={bar}>
        {tabs.map((t) => {
          const title = t.title.trim() || "Untitled";
          return (
            <div key={t.id} data-tab={t.id} className={`tab${t.id === activeId ? " is-active" : ""}`}>
              <button
                role="tab"
                aria-selected={t.id === activeId}
                className="tab-title"
                title={title}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  drag.current = { id: t.id, x: e.clientX };
                  onSelect(t.id);
                }}
                onClick={() => onSelect(t.id)}
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                onDoubleClick={() => onOpenWindow(t.id)}
                onAuxClick={(e) => e.button === 1 && onClose(t.id)}
              >
                {title}
              </button>
              {tabs.length > 1 && (
                <button className="tab-close" title={`Close tab${t.id === activeId ? ` (${kbd("Ctrl+W")})` : ""}`} aria-label={`Close ${title}`} onClick={() => onClose(t.id)}>
                  <Icon name="x" size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button className="tab-new" onClick={onNew} title="New note in a new tab" aria-label="New note in a new tab">
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}
