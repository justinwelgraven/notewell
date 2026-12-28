import { Fragment, useEffect, useRef } from "react";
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
  /** An empty tab is showing, right after the active one. */
  blank: boolean;
  onCloseBlank: () => void;
  /** "+": an empty tab. */
  onNew: () => void;
  onOpenWindow: (id: string) => void;
}

/** Desktop: the open notes as tabs above the note. Middle-click closes, dragging reorders (pointer events only). */
export default function TabBar({ tabs, activeId, blank, onCloseBlank, onSelect, onClose, onReorder, onNew, onOpenWindow }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number } | null>(null);
  useEffect(() => {
    bar.current?.querySelector(".tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, tabs.length, blank]);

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
          const active = t.id === activeId && !blank;
          return (
            <Fragment key={t.id}>
            <div data-tab={t.id} className={`tab${active ? " is-active" : ""}`}>
              <button
                role="tab"
                aria-selected={active}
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
                <button className="tab-close" title={`Close tab${active ? ` (${kbd("Ctrl+W")})` : ""}`} aria-label={`Close ${title}`} onClick={() => onClose(t.id)}>
                  <Icon name="x" size={12} />
                </button>
              )}
            </div>
            {blank && t.id === activeId && (
              <div className="tab is-active">
                <span className="tab-title tab-blank" role="tab" aria-selected="true">New tab</span>
                <button className="tab-close" title={`Close tab (${kbd("Ctrl+W")})`} aria-label="Close the new tab" onClick={onCloseBlank}>
                  <Icon name="x" size={12} />
                </button>
              </div>
            )}
            </Fragment>
          );
        })}
      </div>
      <button className="tab-new" onClick={onNew} title={`New tab (${kbd("Ctrl+T")})`} aria-label="New tab">
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}
