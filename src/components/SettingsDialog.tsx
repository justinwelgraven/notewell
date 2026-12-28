import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Notebook, SortMode } from "../types";
import type { BackupUi, SyncUi } from "../app/types";
import { isMac, kbd, QUICK_NOTE_KEYS } from "../lib/keys";
import { ACCENTS, NOTE_FONT, NOTE_MARGIN, setPrefs, usePrefs, type Prefs, type Theme } from "../lib/prefs";
import { connectRaindrop, disconnectRaindrop, useRaindropConnected } from "../lib/raindrop";
import { isTauri, quitApp } from "../lib/storage";
import { Icon } from "./Icon";
import { SORT_LABELS } from "./NoteList";
import ScreenInfo from "./ScreenInfo";
import { ShortcutsList } from "./ShortcutsDialog";
import { syncLabel } from "./Sidebar";

export type SettingsSection = "general" | "appearance" | "editor" | "sync" | "links" | "backup" | "shortcuts" | "about";

interface Props {
  onClose: () => void;
  /** Desktop layout (three columns): shows the settings that only exist there. */
  wide: boolean;
  notebooks: Notebook[];
  defaultNotebookId: string;
  onDefaultNotebook: (id: string) => void;
  sort: SortMode;
  onSort: (s: SortMode) => void;
  onQuickNote?: () => void;
  sync: SyncUi;
  backup: BackupUi;
  counts: { notes: number; notebooks: number; tags: number };
  /** Desktop: looks for a new version now; "none", or its version number (the update banner then offers it). */
  onCheckUpdate?: () => Promise<string>;
}

const THEMES: { value: Theme; label: string; colors: [string, string] }[] = [
  { value: "light", label: "Light", colors: ["#eeefee", "#ffffff"] },
  { value: "dark", label: "Dark", colors: ["#262629", "#151517"] },
  { value: "system", label: "System", colors: ["#eeefee", "linear-gradient(135deg, #ffffff 50%, #151517 50%)"] },
];

const many = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** One setting: name and explanation on the left, its control on the right. */
function Row({ title, hint, children, stacked }: { title: string; hint?: ReactNode; children?: ReactNode; stacked?: boolean }) {
  return (
    <div className={`set-row${stacked ? " is-stacked" : ""}`}>
      <div className="set-text">
        <span>{title}</span>
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="set-group">
      {title && <h3>{title}</h3>}
      <div className="set-card">{children}</div>
    </section>
  );
}

type OnOff = { [K in keyof Prefs]: Prefs[K] extends boolean ? K : never }[keyof Prefs];

/** An on/off setting stored in the prefs. */
function Switch({ pref, title, hint }: { pref: OnOff; title: string; hint?: string }) {
  const on = usePrefs()[pref];
  return (
    <label className="set-row is-switch">
      <div className="set-text">
        <span>{title}</span>
        {hint && <small>{hint}</small>}
      </div>
      <input type="checkbox" role="switch" className="switch" checked={on} onChange={() => setPrefs({ [pref]: !on })} />
    </label>
  );
}

function Slider({ title, value, min, max, step, normal, onChange }: { title: string; value: number; min: number; max: number; step: number; normal: number; onChange: (n: number) => void }) {
  return (
    <Row title={title} hint={value === normal ? `${value} px (default)` : <>{value} px · <button className="set-link" onClick={() => onChange(normal)}>Reset</button></>}>
      <input type="range" className="set-slider" aria-label={title} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </Row>
  );
}

function DropboxSection({ sync }: { sync: SyncUi }) {
  const [key, setKey] = useState(sync.dropbox.app_key ?? localStorage.getItem("notewell-dbx-key") ?? "");
  const [code, setCode] = useState("");
  const { dropbox, status } = sync;
  if (dropbox.connected) {
    return (
      <div className="dbx">
        <div className="dbx-row">
          <Icon name="cloud" size={16} />
          <div className="dbx-text">
            <strong>Dropbox connected</strong>
            <small>{dropbox.account ?? ""}</small>
            <small className={status?.state === "error" ? "dbx-err" : ""}>
              {status?.state === "error" ? status.message : syncLabel(sync)}
            </small>
          </div>
        </div>
        <div className="dbx-actions">
          {status?.state === "error" && /reconnect/i.test(status.message ?? "") ? (
            <button className="btn btn-primary btn-sm" onClick={sync.disconnect}>Reconnect</button>
          ) : (
            <button className="btn btn-secondary btn-sm" onClick={sync.syncNow}>
              <Icon name="refresh" size={13} /> Sync now
            </button>
          )}
          <button className="btn btn-secondary btn-sm" onClick={sync.disconnect}>Disconnect</button>
        </div>
      </div>
    );
  }
  if (sync.awaitingCode) {
    return (
      <div className="dbx">
        <div className="dbx-text">
          <strong>Almost there</strong>
          <small>Use the <b>Connect Dropbox</b> window: tap <b>Open Dropbox</b>, tap <b>Allow</b>, copy the code and paste it there (or here).</small>
        </div>
        <input
          className="modal-input dbx-input"
          placeholder="Paste the code from Dropbox"
          value={code}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        {sync.error && <small className="dbx-err">{sync.error}</small>}
        <button className="btn btn-primary btn-sm" disabled={!code.trim() || sync.connecting} onClick={() => sync.submitCode(code)}>
          {sync.connecting ? "Connecting…" : "Finish connecting"}
        </button>
        <button className="btn btn-secondary btn-sm" onClick={() => sync.connect(key)}>Open Dropbox again</button>
      </div>
    );
  }
  return (
    <div className="dbx">
      <div className="dbx-text">
        <small>Sync notes between your devices through your own Dropbox. Paste your Dropbox App key (see README for the 2-minute setup).</small>
      </div>
      <input
        className="modal-input dbx-input"
        placeholder="Dropbox App key"
        value={key}
        spellCheck={false}
        onChange={(e) => setKey(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {sync.error && <small className="dbx-err">{sync.error}</small>}
      <button
        className="btn btn-primary btn-sm"
        disabled={!key.trim() || sync.connecting}
        onClick={() => {
          localStorage.setItem("notewell-dbx-key", key.trim());
          sync.connect(key);
        }}
      >
        <Icon name="cloud" size={14} /> {sync.connecting ? "Waiting for Dropbox in your browser…" : "Connect Dropbox"}
      </button>
    </div>
  );
}

function RaindropSection() {
  const connected = useRaindropConnected();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  if (connected) {
    return (
      <div className="dbx">
        <div className="dbx-row">
          <Icon name="link" size={16} />
          <div className="dbx-text">
            <strong>Raindrop.io connected</strong>
            {account && <small>{account}</small>}
            <small>Type [[ in a note to link a saved link.</small>
          </div>
        </div>
        <div className="dbx-actions">
          <button className="btn btn-secondary btn-sm" onClick={() => disconnectRaindrop()}>Disconnect</button>
        </div>
      </div>
    );
  }
  return (
    <div className="dbx">
      <div className="dbx-text">
        <small>
          Link your Raindrop.io bookmarks in notes. In Raindrop.io open Settings → Integrations, create an app, then
          copy its <b>Test token</b> and paste it here.
        </small>
      </div>
      <input
        className="modal-input dbx-input"
        placeholder="Raindrop.io test token"
        value={token}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={(e) => setToken(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {error && <small className="dbx-err">{error}</small>}
      <button
        className="btn btn-primary btn-sm"
        disabled={!token.trim() || busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            setAccount(await connectRaindrop(token));
            setToken("");
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Icon name="link" size={14} /> {busy ? "Checking…" : "Connect Raindrop.io"}
      </button>
    </div>
  );
}

/** Settings: a window with sections (2026-12-28; it was one long dropdown menu). On a phone it fills the screen. */
export default function SettingsDialog(p: Props) {
  const [section, setSection] = useState<SettingsSection>("general");
  const prefs = usePrefs();
  const raindrop = useRaindropConnected();
  const fileRef = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [version, setVersion] = useState("");
  const [update, setUpdate] = useState("");

  useEffect(() => {
    if (isTauri) void import("@tauri-apps/api/app").then(({ getVersion }) => getVersion()).then(setVersion).catch(() => {});
  }, []);
  useEffect(() => {
    // Not when another dialog (e.g. Connect Dropbox) is on top.
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && document.querySelectorAll(".modal-backdrop").length === 1 && p.onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [p.onClose]);
  useEffect(() => {
    body.current?.scrollTo(0, 0);
  }, [section]);

  const sections: { id: SettingsSection; label: string; icon: string; alert?: boolean }[] = [
    { id: "general", label: "General", icon: "gear" },
    { id: "appearance", label: "Appearance", icon: "sun" },
    { id: "editor", label: "Writing", icon: "pencil" },
    { id: "sync", label: "Sync", icon: "cloud", alert: p.sync.status?.state === "error" },
    { id: "links", label: "Saved links", icon: "link" },
    { id: "backup", label: "Backup & export", icon: "download" },
    ...(p.wide ? [{ id: "shortcuts" as const, label: "Shortcuts", icon: "keyboard" }] : []),
    { id: "about", label: "About", icon: "info" },
  ];

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal settings" role="dialog" aria-label="Settings">
        <nav className="set-nav" aria-label="Settings sections">
          <h2>Settings</h2>
          {sections.map((s) => (
            <button key={s.id} className={s.id === section ? "is-active" : ""} aria-current={s.id === section} onClick={() => setSection(s.id)}>
              <Icon name={s.icon} size={16} />
              <span>{s.label}</span>
              {s.alert && <i className="set-alert" title="Needs attention" />}
            </button>
          ))}
        </nav>
        <div className="set-main">
          <header>
            <h2>{sections.find((s) => s.id === section)?.label}</h2>
            <button className="ep-icon-btn" onClick={p.onClose} title="Close (Esc)" aria-label="Close settings">
              <Icon name="x" size={16} />
            </button>
          </header>
          <div className="set-body" ref={body}>
            {section === "general" && (
              <>
                <Group title="Notes">
                  <Row title="Default notebook" hint="Where new notes go when no notebook is open">
                    <select className="set-select" aria-label="Default notebook" value={p.defaultNotebookId} onChange={(e) => p.onDefaultNotebook(e.target.value)}>
                      {p.notebooks.map((nb) => <option key={nb.id} value={nb.id}>{nb.name}</option>)}
                    </select>
                  </Row>
                  <Row title="Sort notes by">
                    <select className="set-select" aria-label="Sort notes by" value={p.sort} onChange={(e) => p.onSort(e.target.value as SortMode)}>
                      {(Object.keys(SORT_LABELS) as SortMode[]).map((s) => <option key={s} value={s}>{SORT_LABELS[s]}</option>)}
                    </select>
                  </Row>
                </Group>
                {p.wide && (
                  <Group title="At the start">
                    <Switch pref="reopenTabs" title="Reopen tabs" hint="Open the notes you had open last time" />
                  </Group>
                )}
                {p.onQuickNote && (
                  <Group title="In the background">
                    <Row title="Quick note" hint={<>Press <kbd>{QUICK_NOTE_KEYS}</kbd> in any app</>}>
                      <button className="btn btn-secondary btn-sm" onClick={() => { p.onClose(); p.onQuickNote!(); }}>Open</button>
                    </Row>
                    <Row title="Quit Notewell" hint={`Closing the window keeps Notewell in the ${isMac ? "menu bar" : "system tray"}, for quick notes and reminders`}>
                      <button className="btn btn-secondary btn-sm" onClick={() => quitApp()}>Quit</button>
                    </Row>
                  </Group>
                )}
              </>
            )}

            {section === "appearance" && (
              <>
                <Group title="Theme">
                  <div className="theme-seg">
                    {THEMES.map((t) => (
                      <button key={t.value} className={prefs.theme === t.value ? "is-active" : ""} onClick={() => setPrefs({ theme: t.value })}>
                        <span className="theme-swatch">
                          <i style={{ background: t.colors[0], flex: "0 0 30%" }} />
                          <i style={{ background: t.colors[1] }} />
                        </span>
                        {t.label}
                      </button>
                    ))}
                  </div>
                </Group>
                <Group title="Accent colour">
                  <div className="accent-seg">
                    {ACCENTS.map((a) => (
                      <button key={a.value} className={prefs.accent === a.value ? "is-active" : ""} onClick={() => setPrefs({ accent: a.value })} title={`${a.label} accent`}>
                        <span className="accent-swatch">
                          <i style={{ background: a.light }} />
                          <i style={{ background: a.dark }} />
                        </span>
                        {a.label}
                      </button>
                    ))}
                  </div>
                </Group>
                <Group title="Note list">
                  <Switch pref="showThumbs" title="Show pictures" hint="A small picture on notes that have one" />
                  {p.wide && <Switch pref="groupNotes" title="Group by date" hint="Today, Yesterday, Previous 7 days…" />}
                </Group>
                {p.wide && (
                  <>
                    <Group title="Notes">
                      <Slider title="Text size" value={prefs.noteFontSize} min={NOTE_FONT.min} max={NOTE_FONT.max} step={1} normal={NOTE_FONT.default} onChange={(n) => setPrefs({ noteFontSize: n })} />
                      <Slider title="Side margins" value={prefs.noteMargin} min={NOTE_MARGIN.min} max={NOTE_MARGIN.max} step={4} normal={NOTE_MARGIN.default} onChange={(n) => setPrefs({ noteMargin: n })} />
                    </Group>
                    <Group title="Panels">
                      <Switch pref="showSidebar" title="Sidebar" hint="Notebooks, tags and search on the left (F9)" />
                      <Switch pref="showOutline" title="Outline" hint={`The note's headings beside it (${kbd("Ctrl+Shift+U")})`} />
                    </Group>
                  </>
                )}
              </>
            )}

            {section === "editor" && (
              <>
                <Group title="Checklists">
                  <Switch pref="checkedToBottom" title="Move ticked items to the bottom" hint="Unticking puts an item back where it was" />
                </Group>
                <Group title="Copying">
                  <Switch pref="waCopy" title="WhatsApp-style formatting" hint="Pastes *bold*, _italic_ and lists into chat apps" />
                </Group>
              </>
            )}

            {section === "sync" && <Group title="Dropbox"><DropboxSection sync={p.sync} /></Group>}
            {section === "links" && (
              <>
                <Group title="Raindrop.io"><RaindropSection /></Group>
                {raindrop && <p className="set-note">Find references and Review links are at the bottom of the sidebar.</p>}
              </>
            )}

            {section === "backup" && (
              <>
                <Group title="Save a copy">
                  <Row title="Back up all notes" hint="One file with every note and picture">
                    <button className="btn btn-secondary btn-sm" onClick={p.backup.exportBackup}>Back up</button>
                  </Row>
                  <Row title="Export as text (Markdown)" hint="Readable in any app">
                    <button className="btn btn-secondary btn-sm" onClick={p.backup.exportMarkdown}>Export</button>
                  </Row>
                </Group>
                <Group title="Get notes back">
                  {p.backup.showDailyBackups && (
                    <Row title="Daily backups" hint="An automatic copy of your notes each day, for the last 14 days">
                      <button className="btn btn-secondary btn-sm" onClick={p.backup.showDailyBackups}>Show</button>
                    </Row>
                  )}
                  <Row title="Restore from a backup" hint="Adds missing notes; never deletes any">
                    <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>Choose file…</button>
                  </Row>
                </Group>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) p.backup.restore(f);
                  }}
                />
              </>
            )}

            {section === "shortcuts" && <ShortcutsList />}

            {section === "about" && (
              <>
                <Group>
                  <Row title="Notewell" hint={version ? `Version ${version}` : undefined}>
                    {p.onCheckUpdate && (
                      <button
                        className="btn btn-secondary btn-sm"
                        disabled={update === "Checking…"}
                        onClick={() => {
                          setUpdate("Checking…");
                          p.onCheckUpdate!().then(
                            (v) => setUpdate(v === "none" ? "You have the newest version" : `Version ${v} is ready to install`),
                            () => setUpdate("Couldn't check, are you online?"),
                          );
                        }}
                      >
                        Check for updates
                      </button>
                    )}
                  </Row>
                  {update && <Row title={update} />}
                  <Row title="Your notes" hint={[many(p.counts.notes, "note"), many(p.counts.notebooks, "notebook"), many(p.counts.tags, "tag")].join(" · ")} />
                  <Row title="Sync" hint={syncLabel(p.sync)} />
                </Group>
                <Group title="Technical details"><ScreenInfo /></Group>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
