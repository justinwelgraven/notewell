import { useEffect, useMemo, useRef, useState } from "react";
import { allTags, type Bookmark } from "../lib/raindrop";
import { loadAllLinks } from "../lib/reviewScan";
import { emptyFilter, findReferences, isEmptyFilter, type RefFilter } from "../lib/findRefs";
import { ENERGIES, choiceFromTags, optionLabel, rowOptions, type Row } from "../lib/reviewTags";
import { parseEmbed } from "../lib/embeds";
import { openExternal } from "../lib/storage";
import { Icon } from "./Icon";
import { useEdgeSwipe } from "../lib/gestures";

const isTouch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;

/**
 * Find references: when a brief comes in, click genre / mood / format / subject (+ rating, extras)
 * and matching saved links show up at once, best rated first, playable in place. Tick the ones that
 * fit and "Create note" puts them in a new note as link cards.
 * All links are read once per session (shared with the review screen), so filtering is instant.
 */

const ROWS: [Row, string][] = [
  ["genres", "Genre"],
  ["moods", "Mood"],
  ["formats", "Format"],
  ["subjects", "Subject"],
];
const SHOW = 60; // results drawn at a time (more on request)

function playerSrc(link: string): string | null {
  const yt = parseEmbed(link);
  if (yt?.provider === "youtube") return `${yt.src}${yt.src.includes("?") ? "&" : "?"}autoplay=1`;
  const vimeo = link.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  return vimeo ? `https://player.vimeo.com/video/${vimeo[1]}?autoplay=1` : null;
}

/** A short "hip-hop · upbeat · commercial" summary of a filter (for the new note's title). */
export function filterSummary(f: RefFilter): string {
  const parts = [...f.genres, ...f.moods, ...f.formats, ...f.subjects].map(optionLabel);
  if (f.energy) parts.push(`${f.energy} energy`);
  if (f.minRating) parts.push(`${f.minRating}★+`);
  if (f.text.trim()) parts.push(`“${f.text.trim()}”`);
  return parts.join(" · ");
}

export default function FindReferences({
  onClose,
  onCreateNote,
}: {
  onClose: () => void;
  onCreateNote: (title: string, links: Bookmark[]) => void;
}) {
  const [all, setAll] = useState<Bookmark[] | null>(null);
  const [loaded, setLoaded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [filter, setFilter] = useState<RefFilter>(emptyFilter);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [playing, setPlaying] = useState<number | null>(null);
  const [shown, setShown] = useState(SHOW);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    loadAllLinks((n) => live && setLoaded(n))
      .then((a) => live && setAll(a))
      .catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        live && setError(/offline|sending request|connection|timed? ?out/i.test(msg) ? "The connection to Raindrop.io dropped while reading your links." : msg);
      });
    allTags()
      .then((t) => live && setTags(t.map((x) => x.name)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [attempt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".refs .modal") && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const results = useMemo(() => (all ? findReferences(all, filter) : []), [all, filter]);
  useEffect(() => setShown(SHOW), [filter]);
  const toggle = (row: Row, o: string) =>
    setFilter((f) => ({ ...f, [row]: f[row].includes(o) ? f[row].filter((x) => x !== o) : [...f[row], o] }));
  const pickedLinks = (all ?? []).filter((b) => picked.has(b.id));

  // Phones: swipe in from the left edge to go back (like a note).
  const rootRef = useRef<HTMLDivElement>(null);
  useEdgeSwipe(rootRef, onClose, isTouch, true);

  return (
    <div className="review refs" role="dialog" aria-label="Find references" ref={rootRef}>
      <header className="review-head">
        <button className="ep-back review-back" onClick={onClose} aria-label="Back to notes">
          <Icon name="chevronLeft" size={22} />
          <span>Notes</span>
        </button>
        <div className="review-title">
          <Icon name="search" size={18} />
          <h2>Find references</h2>
        </div>
        <span className="review-count">
          {all ? `${results.length.toLocaleString()} match${results.length === 1 ? "" : "es"}` : `Loading your links… ${loaded ? loaded.toLocaleString() : ""}`}
        </span>
        <button className="ep-icon-btn review-close" onClick={onClose} title="Close (Esc)">
          <Icon name="x" size={18} />
        </button>
      </header>

      <div className="refs-body">
        <aside className="refs-filters">
          <input
            className="review-search refs-text"
            placeholder="Words (title, note, site)…"
            value={filter.text}
            onChange={(e) => setFilter((f) => ({ ...f, text: e.target.value }))}
          />
          {ROWS.map(([row, title]) => (
            <div className="review-row" key={row}>
              <h3>{title}</h3>
              <div className="review-chips">
                {rowOptions(row, tags).map((o) => (
                  <button key={o} className={`review-chip${filter[row].includes(o) ? " is-on" : ""}`} onClick={() => toggle(row, o)}>
                    {optionLabel(o)}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="review-row">
            <h3>Energy</h3>
            <div className="review-chips">
              {ENERGIES.map((e) => (
                <button key={e} className={`review-chip${filter.energy === e ? " is-on" : ""}`} onClick={() => setFilter((f) => ({ ...f, energy: f.energy === e ? null : e }))}>
                  {e}
                </button>
              ))}
            </div>
          </div>
          <div className="review-row">
            <h3>Extra</h3>
            <div className="review-chips">
              {(["mix", "sfx", "sync"] as const).map((k) => (
                <button key={k} className={`review-chip${filter[k] ? " is-on" : ""}`} onClick={() => setFilter((f) => ({ ...f, [k]: !f[k] }))}>
                  {k === "sfx" ? "sound design" : k}
                </button>
              ))}
            </div>
          </div>
          <div className="review-row">
            <h3>Rating <small>at least</small></h3>
            <div className="review-stars">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  className={`review-star${filter.minRating && n <= filter.minRating ? " is-on" : ""}`}
                  title={filter.minRating === n ? "Any rating" : `At least ${n} star${n > 1 ? "s" : ""}`}
                  onClick={() => setFilter((f) => ({ ...f, minRating: f.minRating === n ? 0 : n }))}
                >
                  <Icon name="star" size={20} filled={!!filter.minRating && n <= filter.minRating} />
                </button>
              ))}
            </div>
          </div>
          {!isEmptyFilter(filter) && (
            <button className="btn btn-secondary btn-sm" onClick={() => setFilter(emptyFilter())}>Clear filters</button>
          )}
        </aside>

        <section className="refs-results">
          {error && (
            <div className="review-empty">
              <p>{error}</p>
              <button className="btn btn-secondary" onClick={() => setAttempt((n) => n + 1)}>
                Try again{loaded ? ` (continues from ${loaded.toLocaleString()})` : ""}
              </button>
            </div>
          )}
          {all && !results.length && <p className="refs-none">No saved links match. Try fewer filters.</p>}
          <div className="refs-grid">
            {results.slice(0, shown).map((b) => {
              const c = choiceFromTags(b.tags);
              const src = playerSrc(b.link);
              const on = picked.has(b.id);
              return (
                <article key={b.id} className={`ref-card${on ? " is-picked" : ""}`}>
                  <div className="ref-media">
                    {playing === b.id && src ? (
                      <iframe src={src} title={b.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
                    ) : (
                      <button className="ref-cover" onClick={() => (src ? setPlaying(b.id) : void openExternal(b.link))} title={src ? "Play" : "Open the video"}>
                        {b.cover ? <img src={b.cover} alt="" loading="lazy" /> : <Icon name="video" size={28} />}
                        <span className="ref-play">{src ? "▶" : <Icon name="external" size={14} />}</span>
                      </button>
                    )}
                    <label className="ref-pick" title="Add to the note">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() =>
                          setPicked((s) => {
                            const n = new Set(s);
                            if (n.has(b.id)) n.delete(b.id);
                            else n.add(b.id);
                            return n;
                          })
                        }
                      />
                    </label>
                  </div>
                  <div className="ref-text">
                    <a href={b.link} onClick={(e) => { e.preventDefault(); void openExternal(b.link); }}>{b.title}</a>
                    <div className="ref-tags">
                      {c.rating ? <span className="ref-stars">{"★".repeat(c.rating)}</span> : null}
                      {[...c.genres, ...c.moods, ...c.formats, ...c.subjects].map((t) => (
                        <span key={t}>{optionLabel(t)}</span>
                      ))}
                      {c.energy && <span>{c.energy}</span>}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {results.length > shown && (
            <button className="btn btn-secondary refs-more" onClick={() => setShown((n) => n + SHOW)}>
              Show more ({(results.length - shown).toLocaleString()} left)
            </button>
          )}
        </section>
      </div>

      <footer className="review-foot">
        <span className="refs-picked">{picked.size ? `${picked.size} selected` : "Tick the references that fit the brief"}</span>
        {picked.size > 0 && <button className="btn btn-secondary" onClick={() => setPicked(new Set())}>Clear selection</button>}
        <span className="review-spacer" />
        <button
          className="btn btn-primary"
          disabled={!picked.size}
          onClick={() => onCreateNote(`References${filterSummary(filter) ? ` — ${filterSummary(filter)}` : ""}`, pickedLinks)}
          title="A new note with the selected links as cards"
        >
          Create note{picked.size ? ` (${picked.size})` : ""}
        </button>
      </footer>
    </div>
  );
}
