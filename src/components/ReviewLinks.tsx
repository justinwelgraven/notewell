import { useCallback, useEffect, useRef, useState } from "react";
import { allTags, bookmarksPage, collectionIdByName, collectionNames, deleteTagEverywhere, saveReviewTags, withoutNotewellLines, type Bookmark, type TagCount } from "../lib/raindrop";
import {
  ENERGIES,
  MAX_FORMATS,
  MAX_GENRES,
  MAX_MOODS,
  MAX_SUBJECTS,
  ROW_MAX,
  ROW_PREFIX,
  BUILT_IN,
  optionLabel,
  normalizeOption,
  rowOptions,
  type Row,
  NOT_USEFUL_TAG,
  choiceFromTags,
  emptyChoice,
  isReviewed,
  isSchemeTag,
  tagsFromChoice,
  targetCollection,
  toggleLimited,
  type ReviewChoice,
} from "../lib/reviewTags";
import { parseEmbed } from "../lib/embeds";
import { openExternal } from "../lib/storage";
import { Icon } from "./Icon";
import ReviewNoteField from "./ReviewNoteField";
import { ConfirmDialog } from "./Menu";

/**
 * Friday review mode: goes through saved Raindrop.io links that don't have a genre yet, one at a time.
 * Watch / listen, click genre + mood (+ energy), and "Save & next" writes the tags to Raindrop.
 * Keys: Enter save & next · S skip · X not useful · ← back · 1–5 rating · L/M/H energy.
 * On save, 5 stars move the link to the "AAA" collection; otherwise a rating (1–4 stars) or a note moves it to "Read".
 */

const SKIPPED_KEY = "notewell-review-skipped";
const loadSkipped = (): Set<number> => new Set(JSON.parse(localStorage.getItem(SKIPPED_KEY) ?? "[]"));
const saveSkipped = (s: Set<number>) => localStorage.setItem(SKIPPED_KEY, JSON.stringify([...s]));

/** An inline player for YouTube and Vimeo; null for other sites (shown as cover + Open). */
function playerSrc(link: string): string | null {
  const yt = parseEmbed(link);
  if (yt?.provider === "youtube") return yt.src;
  const vimeo = link.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}`;
  return null;
}


/** "+" at the end of a row: type a new option, Enter adds and selects it, Esc cancels. */
function AddOption({ onAdd }: { onAdd: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  if (!open)
    return (
      <button className="review-chip review-add" title="Add your own option" onClick={() => setOpen(true)}>
        +
      </button>
    );
  const done = (add: boolean) => {
    if (add && text.trim()) onAdd(text);
    setText("");
    setOpen(false);
  };
  return (
    <input
      className="review-add-input"
      autoFocus
      value={text}
      placeholder="New option…"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        // Enter adds the option here (not "Save & next"); Esc only closes this field.
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          done(e.key === "Enter");
        }
      }}
    />
  );
}

interface Done {
  bookmark: Bookmark;
  tagsBefore: string[];
  /** Saved (counted in "reviewed"), not just skipped. */
  saved: boolean;
}

export default function ReviewLinks({ onClose, onToast }: { onClose: () => void; onToast: (text: string) => void }) {
  const [collection, setCollection] = useState(0);
  const [collections, setCollections] = useState<[number, string][]>([]);
  const [queue, setQueue] = useState<Bookmark[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [allLoaded, setAllLoaded] = useState(false);
  const [choice, setChoice] = useState<ReviewChoice>(emptyChoice);
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<Done[]>([]);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [skipped, setSkipped] = useState<Set<number>>(loadSkipped);
  // Your own options: from your Raindrop tags (g/…, m/…, k/…) plus any added with "+" this session.
  const [raindropTags, setRaindropTags] = useState<TagCount[]>([]);
  const [added, setAdded] = useState<Record<Row, string[]>>({ genres: [], moods: [], formats: [], subjects: [] });
  useEffect(() => {
    allTags().then(setRaindropTags).catch(() => {});
  }, []);
  const limits = ROW_MAX;
  // Deleting one of your own options: removes its tag from every link in Raindrop (after confirming).
  const [deleting, setDeleting] = useState<{ row: Row; option: string; tag: string; count: number } | null>(null);
  const askDelete = (row: Row, option: string) => {
    const tag = `${ROW_PREFIX[row]}/${option}`;
    // Old Kind tags (k/automotive) count for Subject too.
    const tags = row === "subjects" ? [tag, `k/${option}`] : [tag];
    const count = raindropTags.filter((t) => tags.includes(t.name.toLowerCase())).reduce((n, t) => n + t.count, 0);
    setDeleting({ row, option, tag, count });
  };
  const doDelete = async () => {
    if (!deleting) return;
    const { row, option, tag } = deleting;
    setDeleting(null);
    const names = raindropTags.map((t) => t.name).filter((n) => [tag, row === "subjects" ? `k/${option}` : ""].includes(n.toLowerCase()));
    try {
      for (const n of names) await deleteTagEverywhere(n);
      setRaindropTags((ts) => ts.filter((t) => !names.includes(t.name)));
      setAdded((a) => ({ ...a, [row]: a[row].filter((o) => o !== option) }));
      setChoice((c) => ({ ...c, [row]: c[row].filter((o) => o !== option) }));
      // Links still waiting in the queue lose the tag too.
      setQueue((q) => q.map((b) => ({ ...b, tags: b.tags.filter((t) => !names.includes(t)) })));
      onToast(`Deleted “${optionLabel(option)}”${names.length ? " from your links in Raindrop" : ""}`);
    } catch (e) {
      onToast(`Couldn't delete “${optionLabel(option)}”: ${e instanceof Error ? e.message : e}`);
    }
  };

  const addOption = (row: Row, raw: string) => {
    const name = normalizeOption(raw);
    if (!name) return;
    setAdded((a) => (a[row].includes(name) ? a : { ...a, [row]: [...a[row], name] }));
    setChoice((c) => (c[row].includes(name) ? c : { ...c, [row]: toggleLimited(c[row], name, limits[row]) }));
  };
  /** Short "Moved to AAA" message after a save. */
  const [moved, setMoved] = useState<string | null>(null);
  useEffect(() => {
    if (!moved) return;
    const t = setTimeout(() => setMoved(null), 2500);
    return () => clearTimeout(t);
  }, [moved]);
  const page = useRef(0);
  const loadingRef = useRef(false);
  const seen = useRef(new Set<number>());
  const generation = useRef(0); // bumped when starting over; older loads then stop

  const current = queue[0] ?? null;

  // ---- Loading untagged links, a page at a time ----
  const loadMore = useCallback(async () => {
    if (loadingRef.current) return;
    const gen = generation.current;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      let found = 0;
      // Keep paging until a handful of untagged links are found (older pages may all be tagged already).
      while (found < 8) {
        const { items, done } = await bookmarksPage(page.current, collection);
        if (gen !== generation.current) return; // started over meanwhile
        page.current++;
        const fresh = items.filter((b) => !seen.current.has(b.id) && !isReviewed(b) && !skipped.has(b.id));
        items.forEach((b) => seen.current.add(b.id));
        found += fresh.length;
        if (fresh.length) setQueue((q) => [...q, ...fresh]);
        if (done) {
          setAllLoaded(true);
          break;
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // An outdated load (started over meanwhile) leaves the new one alone.
      if (gen === generation.current) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [collection, skipped]);

  // Start over when the collection changes.
  useEffect(() => {
    generation.current++;
    loadingRef.current = false;
    page.current = 0;
    seen.current = new Set();
    setQueue([]);
    setAllLoaded(false);
    void loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collection]);

  useEffect(() => {
    collectionNames()
      .then((m) => setCollections([...m.entries()].filter(([id]) => id !== -1).sort((a, b) => a[1].localeCompare(b[1]))))
      .catch(() => {});
  }, []);

  // Keep a few links ready.
  useEffect(() => {
    if (!loading && !allLoaded && !error && queue.length < 3) void loadMore();
  }, [queue.length, loading, allLoaded, error, loadMore]);

  // A new link: start from the tags it already has (if any).
  useEffect(() => {
    setChoice(current ? choiceFromTags(current.tags) : emptyChoice());
    setNote("");
  }, [current?.id]);

  // ---- Actions ----
  const next = (doneItem: Done | null) => {
    if (doneItem) setHistory((h) => [...h.slice(-49), doneItem]);
    setQueue((q) => q.slice(1));
  };

  const save = (tags: string[], noteLine?: string, moveTo?: string | null) => {
    if (!current) return;
    const b = current;
    next({ bookmark: b, tagsBefore: b.tags, saved: true });
    setReviewedCount((n) => n + 1);
    (async () => {
      let target: number | null = null;
      if (moveTo) {
        target = await collectionIdByName(moveTo);
        if (target == null) onToast(`There's no collection called “${moveTo}” in Raindrop.io: tags saved, link not moved.`);
      }
      await saveReviewTags(b, tags, isSchemeTag, noteLine, target);
      if (target != null && target !== b.collectionId) setMoved(`Moved to ${moveTo}`);
    })().catch((e) => {
      onToast(`Couldn't save tags for “${b.title.slice(0, 40)}”: ${e instanceof Error ? e.message : e}`);
      setQueue((q) => [b, ...q]); // back in front, so nothing is lost
      setReviewedCount((n) => n - 1);
    });
  };

  const saveAndNext = () => {
    if (!current || !choice.genres.length) return;
    const hasNote = !!note.trim() || !!withoutNotewellLines(current.note);
    save(tagsFromChoice(choice), note.trim() ? `Review: ${note.trim()}` : undefined, targetCollection(choice.rating, hasNote));
  };
  const notUseful = () => current && save([NOT_USEFUL_TAG]);
  const skip = () => {
    if (!current) return;
    const s = new Set(skipped).add(current.id);
    setSkipped(s);
    saveSkipped(s);
    next({ bookmark: current, tagsBefore: current.tags, saved: false });
  };
  const back = () => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    if (last.saved) setReviewedCount((n) => Math.max(0, n - 1));
    if (skipped.has(last.bookmark.id)) {
      const s = new Set(skipped);
      s.delete(last.bookmark.id);
      setSkipped(s);
      saveSkipped(s);
    }
    // Show it again with the tags it had before (saving again replaces what was saved).
    setQueue((q) => [{ ...last.bookmark, tags: last.tagsBefore }, ...q]);
  };
  const resetSkipped = () => {
    setSkipped(new Set());
    saveSkipped(new Set());
    generation.current++;
    loadingRef.current = false;
    page.current = 0;
    seen.current = new Set();
    setQueue([]);
    setAllLoaded(false);
    setTimeout(() => void loadMore());
  };

  // ---- Keys ----
  const keyActions = useRef({ saveAndNext, notUseful, skip, back, setChoice, onClose });
  keyActions.current = { saveAndNext, notUseful, skip, back, setChoice, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = keyActions.current;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (e.key === "Escape") return a.onClose();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        return a.saveAndNext();
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "s") a.skip();
      else if (k === "x") a.notUseful();
      else if (e.key === "ArrowLeft") a.back();
      else if (/^[1-5]$/.test(k)) a.setChoice((c) => ({ ...c, rating: c.rating === Number(k) ? null : Number(k) }));
      else if (k === "l" || k === "m" || k === "h") a.setChoice((c) => ({ ...c, energy: ENERGIES[["l", "m", "h"].indexOf(k)] }));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const src = current ? playerSrc(current.link) : null;

  return (
    <div className="review" role="dialog" aria-label="Review saved links">
      <header className="review-head">
        <div className="review-title">
          <Icon name="video" size={18} />
          <h2>Review saved links</h2>
        </div>
        <select className="review-collection" value={collection} onChange={(e) => setCollection(Number(e.target.value))} title="Which links to review">
          <option value={0}>All saved links</option>
          {collections.map(([id, name]) => (
            <option key={id} value={id}>{name}</option>
          ))}
        </select>
        <span className="review-count">{moved ?? `${reviewedCount} reviewed`}</span>
        <button className="ep-icon-btn" onClick={onClose} title="Close (Esc)">
          <Icon name="x" size={18} />
        </button>
      </header>

      {!current ? (
        <div className="review-empty">
          {error ? (
            <>
              <p>{error}</p>
              <button className="btn btn-secondary" onClick={() => void loadMore()}>Try again</button>
            </>
          ) : loading ? (
            <p>Looking for links without a genre…</p>
          ) : (
            <>
              <p><strong>All done.</strong> Every link here has a genre{skipped.size ? `, apart from ${skipped.size} you skipped` : ""}.</p>
              {skipped.size > 0 && <button className="btn btn-secondary" onClick={resetSkipped}>Review the skipped links</button>}
            </>
          )}
        </div>
      ) : (
        <div className="review-body">
          <section className="review-media">
            {src ? (
              <div className="review-player">
                <iframe key={current.id} src={src} title={current.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
              </div>
            ) : (
              <button className="review-cover" onClick={() => openExternal(current.link)} title="Open the video">
                {current.cover ? <img src={current.cover} alt="" /> : <Icon name="video" size={40} />}
                <span className="review-open"><Icon name="external" size={14} /> Open video</span>
              </button>
            )}
            <div className="review-meta">
              <a href={current.link} onClick={(e) => { e.preventDefault(); void openExternal(current.link); }}>{current.title}</a>
              <span>{current.domain}{current.tags.filter((t) => !isSchemeTag(t)).length ? ` · ${current.tags.filter((t) => !isSchemeTag(t)).join(", ")}` : ""}</span>
            </div>
          </section>

          <section className="review-tags">
            {(
              [
                ["genres", "Genre", `up to ${MAX_GENRES}`],
                ["moods", "Mood", `up to ${MAX_MOODS}`],
                ["formats", "Format", `up to ${MAX_FORMATS}`],
                ["subjects", "Subject", `up to ${MAX_SUBJECTS}`],
              ] as [Row, string, string][]
            ).map(([row, title, hint]) => (
              <div className="review-row" key={row}>
                <h3>
                  {title} <small>{hint}</small>
                </h3>
                <div className="review-chips">
                  {rowOptions(row, raindropTags.map((t) => t.name), added[row]).map((o) => (
                    <span key={o} className={`review-opt${BUILT_IN[row].includes(o) ? "" : " is-own"}`}>
                      <button
                        className={`review-chip${choice[row].includes(o) ? " is-on" : ""}`}
                        onClick={() => setChoice((c) => ({ ...c, [row]: toggleLimited(c[row], o, limits[row]) }))}
                      >
                        {optionLabel(o)}
                      </button>
                      {!BUILT_IN[row].includes(o) && (
                        <button className="review-opt-delete" title={`Delete “${optionLabel(o)}”`} aria-label={`Delete ${optionLabel(o)}`} onClick={() => askDelete(row, o)}>
                          <Icon name="x" size={10} />
                        </button>
                      )}
                    </span>
                  ))}
                  <AddOption onAdd={(name) => addOption(row, name)} />
                </div>
              </div>
            ))}
            <div className="review-row review-row-inline">
              <div>
                <h3>Energy</h3>
                <div className="review-chips">
                  {ENERGIES.map((e) => (
                    <button key={e} className={`review-chip${choice.energy === e ? " is-on" : ""}`} onClick={() => setChoice((c) => ({ ...c, energy: c.energy === e ? null : e }))}>
                      {e} <kbd>{e[0].toUpperCase()}</kbd>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h3>Extra</h3>
                <div className="review-chips">
                  <button className={`review-chip${choice.mix ? " is-on" : ""}`} onClick={() => setChoice((c) => ({ ...c, mix: !c.mix }))} title="Saved for the mix">
                    mix
                  </button>
                  <button className={`review-chip${choice.sfx ? " is-on" : ""}`} onClick={() => setChoice((c) => ({ ...c, sfx: !c.sfx }))} title="Saved for the sound design">
                    sound design
                  </button>
                  <button className={`review-chip${choice.sync ? " is-on" : ""}`} onClick={() => setChoice((c) => ({ ...c, sync: !c.sync }))} title="Saved for the sync">
                    sync
                  </button>
                </div>
              </div>
            </div>
            <div className="review-row">
              <h3>Rating <small>5 stars → AAA · 1–4 stars or a note → Read</small></h3>
              <div className="review-stars" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    role="radio"
                    aria-checked={choice.rating === n}
                    className={`review-star${choice.rating && n <= choice.rating ? " is-on" : ""}`}
                    title={`${n} star${n > 1 ? "s" : ""} (${n})${choice.rating === n ? " — click again to clear" : ""}`}
                    onClick={() => setChoice((c) => ({ ...c, rating: c.rating === n ? null : n }))}
                  >
                    <Icon name="star" size={22} filled={!!choice.rating && n <= choice.rating} />
                  </button>
                ))}
              </div>
            </div>
            <ReviewNoteField
              key={current.id}
              onChange={setNote}
              placeholder="Note (optional) — saved in Raindrop, e.g. “great riser at 0:12”. Shift+Enter: new line"
            />
          </section>
        </div>
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete “${optionLabel(deleting.option)}”?`}
          message={
            deleting.count
              ? `The tag ${deleting.tag} is removed from ${deleting.count} link${deleting.count === 1 ? "" : "s"} in Raindrop.io. The links themselves stay. This can't be undone.`
              : "It isn't on any link yet, so it's only removed from this list."
          }
          confirmText="Delete tag"
          onCancel={() => setDeleting(null)}
          onConfirm={() => void doDelete()}
        />
      )}
      <footer className="review-foot">
        <button className="btn btn-secondary" onClick={back} disabled={!history.length} title="Back (←)">
          <Icon name="chevronLeft" size={15} /> Back
        </button>
        <span className="review-spacer" />
        <button className="btn btn-secondary" onClick={notUseful} disabled={!current} title="Not useful: tagged x/not-useful, won't come back (X)">
          Not useful <kbd>X</kbd>
        </button>
        <button className="btn btn-secondary" onClick={skip} disabled={!current} title="Decide later (S)">
          Skip <kbd>S</kbd>
        </button>
        <button className="btn btn-primary" onClick={saveAndNext} disabled={!current || !choice.genres.length} title={choice.genres.length ? "Save tags and show the next link (Enter)" : "Pick at least one genre"}>
          Save &amp; next <kbd>Enter</kbd>
        </button>
      </footer>
    </div>
  );
}
