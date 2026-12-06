import { useCallback, useEffect, useRef, useState } from "react";
import { allTags, bookmarksPage, collectionNames, deleteTagEverywhere, ensureCollection, IN_NOTEWELL_TAG, mergeDuplicates, saveReviewTags, withoutNotewellLines, type Bookmark, type TagCount } from "../lib/raindrop";
import { REVIEWED, reviewDescription } from "../lib/reviewedNotes";
import { addReviewedThisWeek, forgetCachedLinks, loadAllLinks, reviewedThisWeek, scanAll, updateCachedLink, type ScanResult } from "../lib/reviewScan";
import { connectPlayer, formatTime, framedSrc, providerOf, timesIn, withPlayerApi } from "../lib/playerControl";
import type { Editor } from "@tiptap/react";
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
  NOT_FOR_REVIEW_TAG,
  isSetAside,
  choiceFromTags,
  emptyChoice,
  isReviewed,
  isSchemeTag,
  tagsFromChoice,
  toggleLimited,
  type ReviewChoice,
} from "../lib/reviewTags";
import { parseEmbed } from "../lib/embeds";
import { openExternal } from "../lib/storage";
import { Icon } from "./Icon";
import { useEdgeSwipe } from "../lib/gestures";

const isTouch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
import ReviewNoteField from "./ReviewNoteField";
import { ConfirmDialog } from "./Menu";

/**
 * Friday review mode: goes through saved Raindrop.io links that don't have a genre yet, one at a time.
 * Watch / listen, click genre + mood (+ energy), and "Save & next" writes the tags to Raindrop.
 * Keys: Enter save & next · S skip · X not useful · ← back · 1–5 rating · L/M/H energy · T mark moment.
 * Show: new links (no genre yet), already tagged ones (re-review), or all; optionally narrowed by a
 * collection and a Raindrop search. A background pass counts what's left and finds duplicates.
 * On save the link becomes a note in Notewell's "Reviewed" notebook and moves to the "Reviewed" collection in Raindrop.io.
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

type Mode = "new" | "tagged" | "all";
const MODE_LABEL: Record<Mode, string> = { new: "New (no genre yet)", tagged: "Already tagged", all: "All links" };

export interface ReviewedItem {
  b: Bookmark;
  schemeTags: string[];
  description: string;
  rating: number | null;
}

export default function ReviewLinks({
  onClose,
  onToast,
  onReviewed,
  hasReviewNote,
}: {
  onClose: () => void;
  onToast: (text: string) => void;
  /** Puts reviewed links in the "Reviewed" notebook (creates or updates their notes); returns how many were new. */
  onReviewed: (items: ReviewedItem[]) => number;
  hasReviewNote: (raindropId: number) => boolean;
}) {
  const [collection, setCollection] = useState(0);
  const [mode, setMode] = useState<Mode>("new");
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  // Progress + duplicates (one background pass over all links).
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanLoaded, setScanLoaded] = useState(0);
  const [weekCount, setWeekCount] = useState(reviewedThisWeek);
  const [dupOpen, setDupOpen] = useState(false);
  // Links reviewed before reviews went into Notewell: offered for a one-time import into "Reviewed".
  const [toImport, setToImport] = useState<Bookmark[]>([]);
  useEffect(() => {
    let live = true;
    // Also every link in the old "AAA" collection (Justin's picks, 2026-12-06), reviewed or not.
    Promise.all([loadAllLinks(), collectionNames().catch(() => new Map<number, string>())])
      .then(([all, names]) => {
        const aaa = new Set([...names].filter(([, name]) => name.trim().toUpperCase() === "AAA").map(([id]) => id));
        if (live) setToImport(all.filter((b) => (isReviewed(b) || aaa.has(b.collectionId)) && !isSetAside(b) && !hasReviewNote(b.id)));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const importReviewed = () => {
    const items = toImport.map((b) => ({
      b,
      schemeTags: tagsFromChoice(choiceFromTags(b.tags)),
      description: reviewDescription(b),
      rating: choiceFromTags(b.tags).rating,
    }));
    const n = onReviewed(items);
    setToImport([]);
    onToast(`${n.toLocaleString()} link${n === 1 ? "" : "s"} added to the Reviewed notebook`);
  };
  const [merging, setMerging] = useState<{ keep: Bookmark; group: Bookmark[] } | null>(null);
  useEffect(() => {
    let live = true;
    scanAll((n) => live && setScanLoaded(n))
      .then((r) => live && setScan(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  // The player, for "mark moment" and jumping to marked times.
  const playerRef = useRef<HTMLIFrameElement>(null);
  const player = useRef<ReturnType<typeof connectPlayer> | null>(null);
  const noteEditor = useRef<Editor | null>(null);
  const [collections, setCollections] = useState<[number, string][]>([]);
  const [queue, setQueue] = useState<Bookmark[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [allLoaded, setAllLoaded] = useState(false);
  const [choice, setChoice] = useState<ReviewChoice>(emptyChoice);
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<Done[]>([]);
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
  /** Short "Moved to Reviewed" message after a save. */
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
        const { items, done } = await bookmarksPage(page.current, collection, search);
        if (gen !== generation.current) return; // started over meanwhile
        page.current++;
        const wanted = (b: Bookmark) =>
          mode === "new" ? !isReviewed(b) && !skipped.has(b.id) : mode === "tagged" ? isReviewed(b) && !isSetAside(b) : true;
        const fresh = items.filter((b) => !seen.current.has(b.id) && wanted(b));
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
  }, [collection, skipped, mode, search]);

  // Start over when the collection, mode or search changes.
  useEffect(() => {
    generation.current++;
    loadingRef.current = false;
    page.current = 0;
    seen.current = new Set();
    setQueue([]);
    setAllLoaded(false);
    void loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collection, mode, search]);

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
    setWeekCount(addReviewedThisWeek(1));
    if (!isReviewed(b)) setScan((s) => (s ? { ...s, untagged: Math.max(0, s.untagged - 1) } : s));
    (async () => {
      let target: number | null = null;
      if (moveTo) target = await ensureCollection(moveTo); // "Reviewed": created if it isn't there yet
      const savedTags = await saveReviewTags(b, tags, isSchemeTag, noteLine, target);
      updateCachedLink({ ...b, tags: savedTags, collectionId: target ?? b.collectionId, note: noteLine ? `${withoutNotewellLines(b.note)}
${noteLine}`.trim() : b.note });
      if (target != null && target !== b.collectionId) setMoved(`Moved to ${moveTo}`);
    })().catch((e) => {
      onToast(`Couldn't save tags for “${b.title.slice(0, 40)}”: ${e instanceof Error ? e.message : e}`);
      setQueue((q) => [b, ...q]); // back in front, so nothing is lost
      setWeekCount(addReviewedThisWeek(-1));
      if (!isReviewed(b)) setScan((s) => (s ? { ...s, untagged: s.untagged + 1 } : s));
    });
  };

  /**
   * Save & next: the link becomes (or updates) a note in Notewell's "Reviewed" notebook — player or card,
   * description, all tags — and in Raindrop.io it gets the tags and moves to the "Reviewed" collection.
   */
  const saveAndNext = () => {
    if (!current || !choice.genres.length) return;
    const tags = tagsFromChoice(choice);
    const typed = note.trim();
    onReviewed([{ b: current, schemeTags: tags, description: typed || reviewDescription(current), rating: choice.rating }]);
    save([...tags, IN_NOTEWELL_TAG], typed ? `Review: ${typed}` : undefined, REVIEWED);
  };
  /** A save that doesn't need reviewing: tagged x/not-for-review, never shown for review again. */
  const notForReview = () => current && save([NOT_FOR_REVIEW_TAG]);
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
    if (last.saved) {
      setWeekCount(addReviewedThisWeek(-1));
      if (!isReviewed({ tags: last.tagsBefore })) setScan((s) => (s ? { ...s, untagged: s.untagged + 1 } : s));
    }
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

  // ---- Moments: the player's current time into the note ----
  const markMoment = async () => {
    const p = player.current;
    if (!noteEditor.current || !p) return;
    const seconds = await p.getTime();
    const ed = noteEditor.current;
    if (!ed || ed.isDestroyed || player.current !== p) return; // moved on to another link meanwhile
    if (seconds == null) {
      window.dispatchEvent(new CustomEvent("notewell:toast", { detail: "The player hasn't reported its time yet. Press play first, then mark the moment." }));
      return;
    }
    const stamp = `${formatTime(seconds)} — `;
    const chain = ed.chain().focus("end");
    (ed.isEmpty ? chain : chain.setHardBreak()).insertContent(stamp).run();
  };

  // ---- Duplicates: keep one, merge the others into it (they go to Raindrop's Trash) ----
  const doMerge = async () => {
    if (!merging) return;
    const { keep, group } = merging;
    setMerging(null);
    const others = group.filter((b) => b.id !== keep.id);
    try {
      const merged = await mergeDuplicates(keep, others);
      const gone = new Set(others.map((b) => b.id));
      forgetCachedLinks([...gone]);
      updateCachedLink(merged);
      const untaggedGone = others.filter((b) => !isReviewed(b)).length;
      setScan((s) => (s ? { ...s, total: s.total - gone.size, untagged: Math.max(0, s.untagged - untaggedGone), duplicates: s.duplicates.filter((g) => !g.some((b) => b.id === keep.id)) } : s));
      setQueue((q) => q.filter((b) => !gone.has(b.id)).map((b) => (b.id === keep.id ? merged : b)));
      onToast(`Kept “${keep.title.slice(0, 40)}”; ${others.length} duplicate${others.length === 1 ? "" : "s"} moved to Raindrop's Trash`);
    } catch (e) {
      onToast(`Couldn't merge: ${e instanceof Error ? e.message : e}`);
    }
  };

  // ---- Keys ----
  const keyActions = useRef({ saveAndNext, notForReview, skip, back, setChoice, onClose, markMoment });
  keyActions.current = { saveAndNext, notForReview, skip, back, setChoice, onClose, markMoment };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = keyActions.current;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (e.key === "Escape") {
        // A dialog or the duplicates list closes first.
        if (document.querySelector(".review .modal, .review-dups")) return;
        return a.onClose();
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        return a.saveAndNext();
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "s") a.skip();
      else if (k === "x") a.notForReview();
      else if (e.key === "ArrowLeft") a.back();
      else if (k === "t") a.markMoment();
      else if (/^[1-5]$/.test(k)) a.setChoice((c) => ({ ...c, rating: c.rating === Number(k) ? null : Number(k) }));
      else if (k === "l" || k === "m" || k === "h") a.setChoice((c) => ({ ...c, energy: ENERGIES[["l", "m", "h"].indexOf(k)] }));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Phones: swipe in from the left edge to go back (like a note).
  const rootRef = useRef<HTMLDivElement>(null);
  useEdgeSwipe(rootRef, onClose, isTouch, true);

  const rawSrc = current ? playerSrc(current.link) : null;
  const src = rawSrc ? withPlayerApi(rawSrc) : null;
  const provider = src ? providerOf(src) : null;
  // Connect to the player when a new video loads.
  useEffect(() => {
    const el = playerRef.current;
    if (!el || !provider) return;
    const c = connectPlayer(el, provider);
    player.current = c;
    return () => {
      c.disconnect();
      if (player.current === c) player.current = null;
    };
  }, [current?.id, provider]);
  const moments = current ? timesIn(`${withoutNotewellLines(current.note)}\n${note}`) : [];
  const progress = scan
    ? `${scan.untagged.toLocaleString()} without genre · ${weekCount} this week`
    : `Counting links… ${scanLoaded ? scanLoaded.toLocaleString() : ""}`;

  return (
    <div className="review" role="dialog" aria-label="Review saved links" ref={rootRef}>
      <header className="review-head">
        <button className="ep-back review-back" onClick={onClose} aria-label="Back to notes">
          <Icon name="chevronLeft" size={22} />
          <span>Notes</span>
        </button>
        <div className="review-title">
          <Icon name="video" size={18} />
          <h2>Review saved links</h2>
        </div>
        <select className="review-collection" value={mode} onChange={(e) => setMode(e.target.value as Mode)} title="Which links to show">
          {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
            <option key={m} value={m}>{MODE_LABEL[m]}</option>
          ))}
        </select>
        <input
          className="review-search"
          placeholder="Search, e.g. #g/hiphop"
          value={searchDraft}
          onChange={(e) => setSearchDraft(e.target.value)}
          onBlur={() => setSearch(searchDraft)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") setSearchDraft(search);
              else setSearch(searchDraft);
              (e.target as HTMLInputElement).blur();
            }
          }}
          title="Raindrop search: words, or tags like #g/hiphop #m/upbeat (all must match). Enter to apply."
        />
        <select className="review-collection" value={collection} onChange={(e) => setCollection(Number(e.target.value))} title="Which collection">
          <option value={0}>All saved links</option>
          {collections.map(([id, name]) => (
            <option key={id} value={id}>{name}</option>
          ))}
        </select>
        <span className="review-count" title="Links without a genre (all collections) · reviewed this week on this device">{moved ?? progress}</span>
        {!!scan?.duplicates.length && (
          <button className="btn btn-secondary btn-sm" onClick={() => setDupOpen(true)} title="The same video saved more than once">
            Duplicates ({scan.duplicates.length})
          </button>
        )}
        <button className="ep-icon-btn review-close" onClick={onClose} title="Close (Esc)">
          <Icon name="x" size={18} />
        </button>
      </header>
      {toImport.length > 0 && (
        <div className="review-import">
          <span>
            <strong>{toImport.length.toLocaleString()}</strong> link{toImport.length === 1 ? " you reviewed earlier (or saved in AAA) isn't" : "s you reviewed earlier (or saved in AAA) aren't"}{" "}
            in your Reviewed notebook yet.
          </span>
          <button className="btn btn-primary btn-sm" onClick={importReviewed}>
            Add them as notes
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setToImport([])}>
            Not now
          </button>
        </div>
      )}

      {!current ? (
        <div className="review-empty">
          {error ? (
            <>
              <p>{error}</p>
              <button className="btn btn-secondary" onClick={() => void loadMore()}>Try again</button>
            </>
          ) : loading ? (
            <p>{mode === "new" ? "Looking for links without a genre…" : "Loading links…"}</p>
          ) : (
            <>
              {mode === "new" ? (
                <p><strong>All done.</strong> Every link here has a genre{skipped.size ? `, apart from ${skipped.size} you skipped` : ""}.</p>
              ) : (
                <p>No {mode === "tagged" ? "tagged " : ""}links here{search ? ` for “${search}”` : ""}.</p>
              )}
              {mode === "new" && skipped.size > 0 && <button className="btn btn-secondary" onClick={resetSkipped}>Review the skipped links</button>}
            </>
          )}
        </div>
      ) : (
        <div className="review-body">
          <section className="review-media">
            {src ? (
              <div className="review-player">
                <iframe ref={playerRef} key={current.id} src={framedSrc(src)} title={current.title} referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
              </div>
            ) : (
              <button className="review-cover" onClick={() => openExternal(current.link)} title="Open the video">
                {current.cover ? <img src={current.cover} alt="" /> : <Icon name="video" size={40} />}
                <span className="review-open"><Icon name="external" size={14} /> Open video</span>
              </button>
            )}
            {provider && (
              <div className="review-moments">
                <button className="btn btn-secondary btn-sm" onClick={markMoment} title="Add the current time to the note (T)">
                  <Icon name="history" size={14} /> Mark moment <kbd>T</kbd>
                </button>
                {moments.map((m) => (
                  <button key={m.seconds} className="review-moment" onClick={() => player.current?.seek(m.seconds)} title="Jump to this moment">
                    {m.label}
                  </button>
                ))}
              </div>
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
              <h3>Rating <small>5 stars = starred note</small></h3>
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
              onEditor={(ed) => (noteEditor.current = ed)}
              placeholder="Description (optional) — goes in the note, e.g. “great riser at 0:12”. Shift+Enter: new line"
            />
          </section>
        </div>
      )}

      {dupOpen && scan && (
        <div className="review-dups" role="dialog" aria-label="Duplicates">
          <div className="review-dups-head">
            <h3>Duplicates <small>the same video saved more than once</small></h3>
            <button className="ep-icon-btn" onClick={() => setDupOpen(false)} title="Close">
              <Icon name="x" size={16} />
            </button>
          </div>
          {!scan.duplicates.length && <p className="review-dups-empty">No duplicates left.</p>}
          {scan.duplicates.map((group) => (
            <div className="review-dup-group" key={group[0].id}>
              {group.map((b) => (
                <div className="review-dup" key={b.id}>
                  {b.cover ? <img src={b.cover} alt="" /> : <span className="review-dup-noimg"><Icon name="video" size={18} /></span>}
                  <div className="review-dup-text">
                    <a href={b.link} onClick={(e) => { e.preventDefault(); void openExternal(b.link); }}>{b.title}</a>
                    <span>
                      {collections.find(([id]) => id === b.collectionId)?.[1] ?? "Unsorted"}
                      {b.created ? ` · saved ${new Date(b.created).toLocaleDateString()}` : ""}
                      {b.tags.length ? ` · ${b.tags.join(", ")}` : ""}
                    </span>
                  </div>
                  <button className="btn btn-secondary btn-sm" onClick={() => setMerging({ keep: b, group })}>Keep this one</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {merging && (
        <ConfirmDialog
          title="Keep this one?"
          message={`“${merging.keep.title.slice(0, 60)}” keeps all tags and notes from its ${merging.group.length - 1} duplicate${merging.group.length === 2 ? "" : "s"}; the duplicate${merging.group.length === 2 ? " goes" : "s go"} to Raindrop's Trash (you can restore from there).`}
          confirmText="Keep this one"
          onCancel={() => setMerging(null)}
          onConfirm={() => void doMerge()}
        />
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
        <button className="btn btn-secondary" onClick={notForReview} disabled={!current} title="Doesn't need reviewing: tagged x/not-for-review, won't come back (X)">
          Not for review <kbd>X</kbd>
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
