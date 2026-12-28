import { useState } from "react";
import type { AppData, Note, View } from "../types";
import { kbd, QUICK_NOTE_KEYS } from "../lib/keys";
import { Icon } from "./Icon";
import { Dropdown, MenuItem } from "./Menu";
import { isDark, setPrefs, usePrefs } from "../lib/prefs";
import { relativeDate } from "../lib/util";
import type { SyncUi } from "../app/types";
import { useRaindropConnected } from "../lib/raindrop";

interface Props {
  data: AppData;
  view: View;
  onView: (v: View) => void;
  search: string;
  onSearch: (s: string) => void;
  onNewNote: () => void;
  /** Notes in the "Templates" notebook (lib/templates.ts). */
  templates?: Note[];
  onNewFromTemplate?: (templateId: string) => void;
  onNewNotebook: () => void;
  onRenameNotebook: (id: string) => void;
  onDeleteNotebook: (id: string) => void;
  onStackNotebook: (id: string) => void;
  onUnstackNotebook: (id: string) => void;
  onRenameStack: (stack: string) => void;
  onRemoveStack: (stack: string) => void;
  onRenameTag: (tag: string) => void;
  /** Raindrop.io connected: opens the Friday review mode for saved links. */
  onReviewLinks: () => void;
  /** Notes with a reminder, and how many are due. */
  reminderCount: number;
  dueCount: number;
  /** Raindrop.io connected: find saved links by genre / mood / … for a brief. */
  onFindReferences: () => void;
  onDeleteTag: (tag: string) => void;
  allTags: string[];
  searchRef: React.RefObject<HTMLInputElement | null>;
  width?: number;
  onQuickNote?: () => void;
  sync?: SyncUi;
  onSettings: () => void;
  /** Desktop: hides the sidebar. */
  onHide?: () => void;
}

export function syncLabel(sync: SyncUi): string {
  if (!sync.dropbox.connected) return "Not syncing";
  const s = sync.status;
  if (!s || s.state === "syncing") return "Syncing…";
  if (s.state === "offline") return "Offline · will sync later";
  if (s.state === "error") return "Sync problem";
  return s.lastSync ? `Synced ${relativeDate(s.lastSync).toLowerCase()}` : "Synced";
}

export default function Sidebar(p: Props) {
  const [nbOpen, setNbOpen] = useState(true);
  const [tagsOpen, setTagsOpen] = useState(false);
  const live = p.data.notes.filter((n) => !n.trashedAt);
  const countIn = (id: string) => live.filter((n) => n.notebookId === id).length;
  const trashCount = p.data.notes.length - live.length;
  const is = (v: View) => JSON.stringify(v) === JSON.stringify(p.view);
  const notebooks = [...p.data.notebooks].sort((a, b) => a.name.localeCompare(b.name));
  const raindropOn = useRaindropConnected();
  const tagCount = (t: string) => live.filter((n) => n.tags.includes(t)).length;
  // Notebooks and stacks, sorted together by name (Evernote-style); a stack lists its notebooks.
  const groups: { stack: string | null; name: string; notebooks: typeof notebooks }[] = [];
  for (const nb of notebooks) {
    if (!nb.stack) groups.push({ stack: null, name: nb.name, notebooks: [nb] });
    else {
      const g = groups.find((x) => x.stack === nb.stack);
      if (g) g.notebooks.push(nb);
      else groups.push({ stack: nb.stack, name: nb.stack, notebooks: [nb] });
    }
  }
  groups.sort((a, b) => a.name.localeCompare(b.name));
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem("notewell-stacks-closed") ?? "[]")));
  const toggleStack = (s: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      localStorage.setItem("notewell-stacks-closed", JSON.stringify([...next]));
      return next;
    });

  const notebookRow = (nb: (typeof notebooks)[number], nested: boolean) => (
    <div
      key={nb.id}
      className={`sb-item sb-sub${nested ? " is-nested" : ""}${is({ kind: "notebook", id: nb.id }) ? " is-active" : ""}`}
      onClick={() => p.onView({ kind: "notebook", id: nb.id })}
      onDoubleClick={() => p.onRenameNotebook(nb.id)}
    >
      <span className="sb-sub-name">{nb.name}</span>
      <span className="sb-count">{countIn(nb.id)}</span>
      <span className="sb-sub-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Dropdown trigger={<Icon name="more" size={14} />} triggerClassName="sb-sub-menu" align="right" title="Notebook actions">
        {(close) => (
          <>
            <MenuItem onSelect={() => { close(); p.onRenameNotebook(nb.id); }}>Rename notebook</MenuItem>
            <MenuItem onSelect={() => { close(); p.onStackNotebook(nb.id); }}>{nb.stack ? "Move to another stack…" : "Add to stack…"}</MenuItem>
            {nb.stack && <MenuItem onSelect={() => { close(); p.onUnstackNotebook(nb.id); }}>Remove from stack</MenuItem>}
            <MenuItem danger onSelect={() => { close(); p.onDeleteNotebook(nb.id); }}>
              Delete notebook
            </MenuItem>
          </>
        )}
      </Dropdown></span>
    </div>
  );

  return (
    <aside className="sidebar" style={{ width: p.width }}>
      <div className="sb-account">
        <button className="sb-account-btn" onClick={p.onSettings} title={`Settings (${kbd("Ctrl+,")})`}>
          <span className="sb-avatar">N</span>
          <span className="sb-account-name">Notewell</span>
          <Icon name="gear" size={15} />
        </button>
        {p.onHide && (
          <button className="sb-hide" onClick={p.onHide} title="Hide sidebar (F9)" aria-label="Hide sidebar">
            <Icon name="sidebar" size={17} />
          </button>
        )}
      </div>

      <div className="sb-search">
        <Icon name="search" size={16} />
        <input
          ref={p.searchRef}
          placeholder="Search"
          title='Search notes. Filters: tag:name · notebook:name · is:starred · is:pinned · is:reminder · "exact words"'
          value={p.search}
          onChange={(e) => p.onSearch(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && p.onSearch("")}
          spellCheck={false}
        />
        {p.search && (
          <button className="sb-search-clear" onClick={() => p.onSearch("")} title="Clear search">
            <Icon name="x" size={14} />
          </button>
        )}
      </div>

      <div className="sb-new">
        <button className="sb-new-btn" onClick={p.onNewNote} title={`New note (${kbd("Ctrl+N")})`}>
          <Icon name="plus" size={18} />
          <span>New</span>
        </button>
        <Dropdown
          trigger={<Icon name="chevronDown" size={16} />}
          triggerClassName="sb-new-more"
          title="More options"
        >
          {(close) => (
            <>
              <MenuItem onSelect={() => { close(); p.onNewNote(); }} shortcut={kbd("Ctrl+N")}>Note</MenuItem>
              <MenuItem onSelect={() => { close(); p.onNewNotebook(); }}>Notebook</MenuItem>
              <div className="menu-sep" />
              <div className="menu-heading">From template</div>
              {p.templates?.length ? (
                p.templates.map((t) => (
                  <MenuItem key={t.id} onSelect={() => { close(); p.onNewFromTemplate?.(t.id); }}>
                    <Icon name="template" size={15} /> {t.title.trim() || "Untitled"}
                  </MenuItem>
                ))
              ) : (
                <div className="menu-hint">Open a note's ⋯ menu and choose “Save as template”.</div>
              )}
              <div className="menu-sep" />
              {p.onQuickNote && (
                <MenuItem onSelect={() => { close(); p.onQuickNote!(); }} shortcut={QUICK_NOTE_KEYS}>Quick note window</MenuItem>
              )}
            </>
          )}
        </Dropdown>
      </div>

      <nav className="sb-nav">
        <button className={`sb-item${is({ kind: "shortcuts" }) ? " is-active" : ""}`} onClick={() => p.onView({ kind: "shortcuts" })}>
          <Icon name="star" size={18} />
          <span>Shortcuts</span>
        </button>
        <button className={`sb-item${is({ kind: "all" }) ? " is-active" : ""}`} onClick={() => p.onView({ kind: "all" })}>
          <Icon name="note" size={18} />
          <span>Notes</span>
          <span className="sb-count">{live.length}</span>
        </button>
        {p.reminderCount > 0 && (
          <button className={`sb-item${is({ kind: "reminders" }) ? " is-active" : ""}`} onClick={() => p.onView({ kind: "reminders" })}>
            <Icon name="bell" size={18} />
            <span>Reminders</span>
            {p.dueCount > 0 ? <span className="sb-due" title={`${p.dueCount} due`}>{p.dueCount}</span> : <span className="sb-count">{p.reminderCount}</span>}
          </button>
        )}

        <div className="sb-group">
          <div className="sb-item sb-group-head">
            <button className="sb-caret" onClick={() => setNbOpen((o) => !o)} title={nbOpen ? "Collapse" : "Expand"}>
              <Icon name={nbOpen ? "chevronDown" : "chevronRight"} size={14} />
            </button>
            <Icon name="notebook" size={18} />
            <span onClick={() => setNbOpen((o) => !o)}>Notebooks</span>
            <button className="sb-add" onClick={p.onNewNotebook} title="New notebook">
              <Icon name="plus" size={14} />
            </button>
          </div>
          {nbOpen &&
            groups.map((g) =>
              g.stack === null ? (
                notebookRow(g.notebooks[0], false)
              ) : (
                <div key={`stack:${g.stack}`}>
                  <div className="sb-item sb-sub sb-stack" onClick={() => toggleStack(g.stack!)}>
                    <Icon name={collapsed.has(g.stack) ? "chevronRight" : "chevronDown"} size={12} className="sb-stack-caret" />
                    <Icon name="stack" size={15} className="sb-stack-icon" />
                    <span className="sb-sub-name">{g.stack}</span>
                    <span className="sb-count">{g.notebooks.reduce((s, nb) => s + countIn(nb.id), 0)}</span>
                    <span className="sb-sub-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                    <Dropdown trigger={<Icon name="more" size={14} />} triggerClassName="sb-sub-menu" align="right" title="Stack actions">
                      {(close) => (
                        <>
                          <MenuItem onSelect={() => { close(); p.onRenameStack(g.stack!); }}>Rename stack</MenuItem>
                          <MenuItem onSelect={() => { close(); p.onRemoveStack(g.stack!); }}>Remove stack (keeps notebooks)</MenuItem>
                        </>
                      )}
                    </Dropdown></span>
                  </div>
                  {!collapsed.has(g.stack) && g.notebooks.map((nb) => notebookRow(nb, true))}
                </div>
              ),
            )}
        </div>

        <div className="sb-group">
          <div className="sb-item sb-group-head" onClick={() => setTagsOpen((o) => !o)}>
            <span className="sb-caret">
              <Icon name={tagsOpen ? "chevronDown" : "chevronRight"} size={14} />
            </span>
            <Icon name="tag" size={18} />
            <span>Tags</span>
          </div>
          {tagsOpen &&
            (p.allTags.length === 0 ? (
              <div className="sb-empty">No tags yet</div>
            ) : (
              p.allTags.map((t) => (
                <div
                  key={t}
                  className={`sb-item sb-sub${is({ kind: "tag", tag: t }) ? " is-active" : ""}`}
                  onClick={() => p.onView({ kind: "tag", tag: t })}
                  onDoubleClick={() => p.onRenameTag(t)}
                >
                  <span className="sb-sub-name">{t}</span>
                  <span className="sb-count">{tagCount(t)}</span>
                  <span className="sb-sub-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                  <Dropdown trigger={<Icon name="more" size={14} />} triggerClassName="sb-sub-menu" align="right" title="Tag actions">
                    {(close) => (
                      <>
                        <MenuItem onSelect={() => { close(); p.onRenameTag(t); }}>Rename tag</MenuItem>
                        <MenuItem danger onSelect={() => { close(); p.onDeleteTag(t); }}>Delete tag</MenuItem>
                      </>
                    )}
                  </Dropdown></span>
                </div>
              ))
            ))}
        </div>

        <div className="sb-spacer" />

        {/* Saved-link tools (Raindrop.io), apart from the note views */}
        {raindropOn && (
          <div className="sb-tools">
            <button className="sb-item" onClick={p.onFindReferences} title="Find saved links by genre, mood, format … for a brief">
              <Icon name="search" size={18} />
              <span>Find references</span>
            </button>
            <button className="sb-item" onClick={p.onReviewLinks} title="Tag saved Raindrop.io links by genre and mood">
              <Icon name="video" size={18} />
              <span>Review links</span>
            </button>
          </div>
        )}

        <button className={`sb-item${is({ kind: "trash" }) ? " is-active" : ""}`} onClick={() => p.onView({ kind: "trash" })}>
          <Icon name="trash" size={18} />
          <span>Trash</span>
          {trashCount > 0 && <span className="sb-count">{trashCount}</span>}
        </button>
      </nav>
      <div className="sb-foot">
        {p.sync?.dropbox.connected && (
          <button
            className={`sb-sync sb-sync-${p.sync.status?.state ?? "syncing"}`}
            onClick={p.sync.syncNow}
            title={p.sync.status?.message ?? "Click to sync now"}
          >
            <Icon name={p.sync.status?.state === "offline" || p.sync.status?.state === "error" ? "cloudOff" : "cloud"} size={14} />
            <span>{syncLabel(p.sync)}</span>
          </button>
        )}
        <ThemeToggle />
      </div>
    </aside>
  );
}

/** Light ⇄ dark in one click (Settings → Theme still offers "System"). */
function ThemeToggle() {
  usePrefs();
  const dark = isDark();
  return (
    <button
      className="sb-theme"
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => setPrefs({ theme: dark ? "light" : "dark" })}
    >
      <Icon name={dark ? "sun" : "moon"} size={16} />
    </button>
  );
}
