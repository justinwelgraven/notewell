import { memo, useCallback, useEffect, useRef, useState } from "react";
import { attachmentHit, parseSearch, wordRanges } from "../lib/search";
import { IMAGE_THUMB_PREFIX, loadImage } from "../lib/images";
import { PULL_TRIGGER, useEdgeSwipe, useLongPress, usePullToRefresh } from "../lib/gestures";
import type { Note, NoteFilter, Notebook, SortMode } from "../types";
import { relativeDate, shortAgo } from "../lib/util";
import { kbd } from "../lib/keys";
import { usePrefs } from "../lib/prefs";
import { Icon } from "./Icon";
import { Dropdown, MenuItem } from "./Menu";

interface Props {
  /** Search filters (notebook / tag / date). */
  filter: NoteFilter;
  onFilter: (f: NoteFilter) => void;
  filterNotebooks: Notebook[];
  filterTags: string[];
  /** For reminders: due ones are shown in red. */
  now: number;
  inert?: boolean;
  title: string;
  notes: Note[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  sort: SortMode;
  onSort: (s: SortMode) => void;
  isTrash: boolean;
  onEmptyTrash: () => void;
  search: string;
  notebookName: (id: string) => string;
  showNotebook: boolean;
  width?: number;
  /** Phone: opens the sidebar drawer. */
  onMenu?: () => void;
  /** Phone: "new note" button in the bottom bar. */
  onNewNote?: () => void;
  /** Touch layouts: search field under the large title. */
  onSearch?: (s: string) => void;
  /** Long-press (touch) or right-click on a note. */
  onNoteMenu: (id: string, at: { x: number; y: number } | null) => void;
  /** Phone/unfolded: pull down to sync, and the sync status line. Undefined when not connected. */
  sync?: { label: string; state: string; onSync: () => void };
  /** Phone/unfolded layout: enables touch gestures. */
  touch?: boolean;
  onListKey: (e: React.KeyboardEvent) => void;
  /** Desktop: Ctrl+click / middle-click opens a note in a new tab, double-click in its own window. */
  onOpenTab?: (id: string) => void;
  onOpenWindow?: (id: string) => void;
  /** Desktop: headings by date. */
  grouped?: boolean;
  /** Desktop: "+" in the header. */
  onNew?: () => void;
  /** Desktop, sidebar hidden: brings it back. */
  onShowSidebar?: () => void;
  /** Desktop, sidebar hidden: the search field is here instead (Ctrl+F). */
  searchRef?: React.RefObject<HTMLInputElement | null>;
  listRef: React.RefObject<HTMLDivElement | null>;
}

const SINCE_LABELS: Record<NoteFilter["since"], string> = {
  any: "Any time",
  today: "Edited today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  year: "This year",
};
const NO_FILTER: NoteFilter = { notebookId: null, tag: null, since: "any" };

export const SORT_LABELS: Record<SortMode, string> = {
  updated: "Date updated",
  created: "Date created",
  title: "Title",
};

/** "Today 14:00", "Tomorrow 9:00", "Mon 3 Dec" … for a reminder. */
function remindLabel(at: number, now: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = (t: number) => new Date(new Date(t).toDateString()).getTime();
  const diff = Math.round((day(at) - day(now)) / 86400000);
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Tomorrow ${time}`;
  if (diff === -1) return `Yesterday ${time}`;
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** Text with the search words marked (each word, accent- and case-insensitive; see lib/search.ts). */
function Marked({ text, query }: { text: string; query: string }) {
  const ranges = query ? wordRanges(text, parseSearch(query).words) : [];
  if (!ranges.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) parts.push(text.slice(at, a));
    parts.push(<mark key={a} className="search-hit">{text.slice(a, b)}</mark>);
    at = b;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

/** List snippet; while searching, starts near the first match so it's visible. */
function snippetOf(text: string, query: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const i = query ? (wordRanges(flat, parseSearch(query).words)[0]?.[0] ?? -1) : -1;
  if (i > 60) return "…" + flat.slice(i - 40, i + 180);
  return flat.slice(0, 220);
}

/** Note-list thumbnail: a web image, or a picture stored in the note ("nwimg:<id>"). */
function Thumb({ src }: { src: string }) {
  const [url, setUrl] = useState<string | null>(src.startsWith(IMAGE_THUMB_PREFIX) ? null : src);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!src.startsWith(IMAGE_THUMB_PREFIX)) return setUrl(src);
    let live = true;
    loadImage(src.slice(IMAGE_THUMB_PREFIX.length))
      .then((d) => live && setUrl(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [src]);
  if (!url || failed) return null;
  return <img className="nl-thumb" src={url} alt="" onError={() => setFailed(true)} />;
}

interface CardProps {
  note: Note;
  selected: boolean;
  isTrash: boolean;
  date: number;
  notebook: string | null;
  query: string;
  press: ReturnType<typeof useLongPress>;
  onPick: (id: string, newTab?: boolean) => void;
  onOpenWindow?: (id: string) => void;
  now: number;
}

/** One note in the list. Memoized: typing in a note only redraws that note's card. */
const NoteCard = memo(function NoteCard({ note: n, selected, isTrash, date, notebook, query, press, onPick, onOpenWindow, now }: CardProps) {
  const { showThumbs } = usePrefs();
  const snippet = snippetOf(n.text, query);
  // Found in a picture, PDF or recording (not in the text itself): show where, with the words marked.
  const found = query ? attachmentHit(n, parseSearch(query).words) : null;
  return (
    <article
      id={`note-${n.id}`}
      role="option"
      aria-selected={selected}
      className={`nl-card${selected ? " is-selected" : ""}${n.pinned && !isTrash ? " is-pinned" : ""}`}
      {...press.bind(n.id)}
      onClick={(e) => {
        if (press.consumeClick()) return; // that tap ended a long-press
        onPick(n.id, e.ctrlKey || e.metaKey);
      }}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()} // no autoscroll
      onDoubleClick={onOpenWindow && ((e) => !e.ctrlKey && !e.metaKey && onOpenWindow(n.id))}
      onAuxClick={(e) => e.button === 1 && onPick(n.id, true)}
    >
      <div className="nl-card-body">
        <div className="nl-card-title">
          {n.pinned && !isTrash && <Icon name="pin" size={12} className="nl-pin" />}
          {n.starred && !isTrash && <Icon name="star" size={12} filled className="nl-star" />}
          <span className="nl-card-title-text"><Marked text={n.title.trim() || "Untitled"} query={query} /></span>
          <span className="nl-card-when" title={new Date(date).toLocaleString()}>{shortAgo(date)}</span>
        </div>
        {found ? (
          <div className="nl-card-found">
            <Icon name={found.kind === "picture" ? "image" : found.kind === "recording" ? "audio" : "paperclip"} size={12} />
            <span className="nl-card-found-text">
              <span className="nl-card-found-kind">In {found.kind === "picture" ? "a picture" : found.kind === "recording" ? "a recording" : found.name || `a ${found.kind}`}:</span>{" "}
              <Marked text={found.snippet} query={query} />
            </span>
          </div>
        ) : (
          <div className="nl-card-snippet">{snippet ? <Marked text={snippet} query={query} /> : <span className="nl-muted">No additional text</span>}</div>
        )}
        <div className="nl-card-meta">
          {n.remindAt != null && !isTrash && (
            <span className={`nl-remind${n.remindAt <= now ? " is-due" : ""}`} title={new Date(n.remindAt).toLocaleString()}>
              <Icon name="bell" size={11} /> {remindLabel(n.remindAt, now)}
            </span>
          )}
          <span className="nl-card-date">{relativeDate(date)}</span>
          {notebook && <span className="nl-card-nb">{notebook}</span>}
          {n.tags.slice(0, 2).map((t) => (
            <span key={t} className="nl-card-tag">{t}</span>
          ))}
        </div>
      </div>
      {n.thumb && showThumbs && <Thumb src={n.thumb} />}
    </article>
  );
});

/** Touch layouts group the list like Apple Notes: Pinned, Today, Yesterday, Previous 7 days, … */
export function groupLabel(n: Note, date: number, now: number, sort: SortMode, isTrash: boolean): string {
  if (n.pinned && !isTrash) return "Pinned";
  if (sort === "title") return "Notes";
  const day = (t: number) => new Date(new Date(t).toDateString()).getTime();
  const days = Math.round((day(now) - day(date)) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 days";
  if (days < 30) return "Previous 30 days";
  const d = new Date(date);
  return d.getFullYear() === new Date(now).getFullYear()
    ? d.toLocaleDateString(undefined, { month: "long" })
    : String(d.getFullYear());
}

export default function NoteList(p: Props) {
  const filterActive = !!p.filter.notebookId || !!p.filter.tag || p.filter.since !== "any";
  const sectionRef = useRef<HTMLElement>(null);
  // Stable callbacks, so the memoized cards don't all redraw on every change.
  const latest = useRef(p);
  latest.current = p;
  const pick = useCallback((id: string, newTab?: boolean) => {
    if (newTab && latest.current.onOpenTab) latest.current.onOpenTab(id);
    else latest.current.onSelect(id);
    // Keep keyboard focus on the list, so arrows and Delete work right away.
    latest.current.listRef.current?.focus({ preventScroll: true });
  }, []);
  const openWindow = useCallback((id: string) => latest.current.onOpenWindow?.(id), []);
  const onNoteMenu = useCallback((id: string, at: { x: number; y: number } | null) => latest.current.onNoteMenu(id, at), []);
  // Swipe in from the left edge opens the sidebar drawer.
  useEdgeSwipe(sectionRef, () => p.onMenu?.(), !!p.touch && !!p.onMenu);
  // Pull the list down to sync with Dropbox.
  const pull = usePullToRefresh(p.listRef, () => p.sync?.onSync(), !!p.touch && !!p.sync);
  const press = useLongPress(onNoteMenu);
  const tools = (
      <div className="nl-tools">
        {p.isTrash && p.notes.length > 0 && (
          <button className="nl-empty-trash" onClick={p.onEmptyTrash}>Empty Trash</button>
        )}
        <Dropdown
          trigger={<Icon name="filter" size={16} />}
          triggerClassName={`nl-tool${filterActive ? " is-filtered" : ""}`}
          align="right"
          title="Filter notes"
        >
          {(close) => (
            <div className="nl-filter-panel">
              <div className="menu-heading">Filter notes</div>
              <label className="nl-filter-row">
                <span>Notebook</span>
                <select value={p.filter.notebookId ?? ""} onChange={(e) => p.onFilter({ ...p.filter, notebookId: e.target.value || null })}>
                  <option value="">Any notebook</option>
                  {p.filterNotebooks.map((nb) => (
                    <option key={nb.id} value={nb.id}>{nb.name}</option>
                  ))}
                </select>
              </label>
              <label className="nl-filter-row">
                <span>Tag</span>
                <select value={p.filter.tag ?? ""} onChange={(e) => p.onFilter({ ...p.filter, tag: e.target.value || null })}>
                  <option value="">Any tag</option>
                  {p.filterTags.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label className="nl-filter-row">
                <span>Edited</span>
                <select value={p.filter.since} onChange={(e) => p.onFilter({ ...p.filter, since: e.target.value as NoteFilter["since"] })}>
                  {(Object.keys(SINCE_LABELS) as NoteFilter["since"][]).map((k) => (
                    <option key={k} value={k}>{SINCE_LABELS[k]}</option>
                  ))}
                </select>
              </label>
              {filterActive && (
                <button className="btn btn-secondary btn-sm nl-filter-clear" onClick={() => { p.onFilter(NO_FILTER); close(); }}>
                  Clear filters
                </button>
              )}
            </div>
          )}
        </Dropdown>
        <Dropdown trigger={<Icon name="sort" size={16} />} triggerClassName="nl-tool" align="right" title="Sort options">
          {(close) => (
            <>
              <div className="menu-heading">Sort by</div>
              {(Object.keys(SORT_LABELS) as SortMode[]).map((s) => (
                <MenuItem key={s} active={p.sort === s} onSelect={() => { p.onSort(s); close(); }}>
                  {p.sort === s && <Icon name="check" size={14} />} {SORT_LABELS[s]}
                </MenuItem>
              ))}
            </>
          )}
        </Dropdown>
        {p.onNew && (
          <button className="nl-tool" onClick={p.onNew} title={`New note (${kbd("Ctrl+N")})`} aria-label="New note">
            <Icon name="plus" size={18} />
          </button>
        )}
      </div>
  );
  // Touch layouts: Apple-style large title, search field, grouped list and a bottom bar.
  const touchList = !!p.touch;
  const groups: { label: string; notes: Note[] }[] = [];
  if (touchList || p.grouped) {
    for (const n of p.notes) {
      const label = groupLabel(n, p.sort === "created" ? n.createdAt : n.updatedAt, p.now, p.sort, p.isTrash);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.notes.push(n);
      else groups.push({ label, notes: [n] });
    }
  }
  const card = (n: Note) => (
    <NoteCard
      key={n.id}
      note={n}
      selected={p.selectedId === n.id}
      isTrash={p.isTrash}
      date={p.sort === "created" ? n.createdAt : n.updatedAt}
      notebook={p.showNotebook ? p.notebookName(n.notebookId) : null}
      query={p.search.trim().toLowerCase()}
      press={press}
      onPick={pick}
      onOpenWindow={p.onOpenWindow ? openWindow : undefined}
      now={p.now}
    />
  );
  return (
    <section className="notelist" inert={p.inert} style={{ width: p.width }} ref={sectionRef}>
      <header className={`nl-header${touchList ? " is-touch" : ""}`}>
        {touchList ? (
          <>
            <div className="nl-navrow">
              {p.onMenu ? (
                <button className="nl-menu" onClick={p.onMenu} title="Menu" aria-label="Open menu">
                  <Icon name="menu" size={22} />
                </button>
              ) : (
                <span />
              )}
              {tools}
            </div>
            <h1 className="nl-large">{p.title}</h1>
            {p.onSearch && (
              <label className="nl-search">
                <Icon name="search" size={16} />
                <input
                  type="search"
                  placeholder="Search"
                  aria-label="Search notes"
                  value={p.search}
                  onChange={(e) => p.onSearch?.(e.target.value)}
                  enterKeyHint="search"
                />
                {p.search && (
                  <button className="nl-search-clear" onClick={() => p.onSearch?.("")} aria-label="Clear search">
                    <Icon name="x" size={14} />
                  </button>
                )}
              </label>
            )}
          </>
        ) : (
          <>
        <div className="nl-title">
          {p.onShowSidebar && (
            <button className="nl-tool nl-show-sidebar" onClick={p.onShowSidebar} title="Show sidebar (F9)" aria-label="Show sidebar">
              <Icon name="sidebar" size={17} />
            </button>
          )}
          <h1>{p.title}</h1>
          <span className="nl-count">{p.notes.length}</span>
          {tools}
        </div>
        {p.searchRef && p.onSearch && (
          <label className="nl-search">
            <Icon name="search" size={16} />
            <input
              ref={p.searchRef}
              placeholder="Search"
              aria-label="Search notes"
              value={p.search}
              spellCheck={false}
              onChange={(e) => p.onSearch?.(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && p.onSearch?.("")}
            />
            {p.search && (
              <button className="nl-search-clear" onClick={() => p.onSearch?.("")} title="Clear search" aria-label="Clear search">
                <Icon name="x" size={12} />
              </button>
            )}
          </label>
        )}
          </>
        )}
        {p.isTrash && p.notes.length > 0 && <div className="nl-trash-note">Notes in Trash are deleted after 30 days</div>}
        {filterActive && (
          <div className="nl-filter-chips">
            {p.filter.notebookId && (
              <button onClick={() => p.onFilter({ ...p.filter, notebookId: null })} title="Remove this filter">
                {p.filterNotebooks.find((nb) => nb.id === p.filter.notebookId)?.name ?? "Notebook"} <Icon name="x" size={10} />
              </button>
            )}
            {p.filter.tag && (
              <button onClick={() => p.onFilter({ ...p.filter, tag: null })} title="Remove this filter">
                #{p.filter.tag} <Icon name="x" size={10} />
              </button>
            )}
            {p.filter.since !== "any" && (
              <button onClick={() => p.onFilter({ ...p.filter, since: "any" })} title="Remove this filter">
                {SINCE_LABELS[p.filter.since]} <Icon name="x" size={10} />
              </button>
            )}
          </div>
        )}
      </header>

      <div
        className={`nl-items${!touchList && (p.showNotebook || p.notes.some((n) => n.remindAt != null)) ? " has-meta" : ""}`}
        ref={p.listRef}
        tabIndex={0}
        role="listbox"
        aria-label="Notes"
        aria-activedescendant={p.selectedId ? `note-${p.selectedId}` : undefined}
        onKeyDown={p.onListKey}
      >
        {p.touch && p.sync && (
          <div className="nl-pull" style={{ height: pull, opacity: Math.min(1, pull / PULL_TRIGGER) }} aria-hidden="true">
            <Icon name="refresh" size={16} />
            <span>{pull >= PULL_TRIGGER ? "Release to sync" : "Pull to sync"}</span>
          </div>
        )}
        {p.notes.length === 0 && (
          <div className="nl-empty">
            {p.search ? (
              <>
                <Icon name="search" size={40} />
                <p>No notes match “{p.search}”</p>
              </>
            ) : p.isTrash ? (
              <>
                <Icon name="trash" size={40} />
                <p>Trash is empty</p>
              </>
            ) : (
              <>
                <Icon name="note" size={40} />
                <p>No notes here yet</p>
                <span>{p.touch ? <>Tap <b>New note</b> at the bottom to create one</> : <>Click <b>+ New</b> to create one</>}</span>
              </>
            )}
          </div>
        )}
        {touchList || p.grouped
          ? groups.map((g) => (
              <div key={g.notes[0].id} className="nl-section">
                <div className="nl-group-label">{g.label}</div>
                <div className="nl-group">{g.notes.map(card)}</div>
              </div>
            ))
          : p.notes.map(card)}
      </div>
      {p.onNewNote && (
        <div className="nl-bottombar">
          <span className="nl-bottombar-side" />
          {p.sync ? (
            <button className={`nl-bottombar-status nl-sync-${p.sync.state}`} onClick={p.sync.onSync} title="Sync now">
              {p.notes.length} {p.notes.length === 1 ? "note" : "notes"} · {p.sync.label.toLowerCase()}
            </button>
          ) : (
            <span className="nl-bottombar-status">
              {p.notes.length} {p.notes.length === 1 ? "note" : "notes"}
            </span>
          )}
          <button className="nl-bottombar-btn" onClick={p.onNewNote} aria-label="New note" title="New note">
            <Icon name="compose" size={24} />
          </button>
        </div>
      )}
    </section>
  );
}
