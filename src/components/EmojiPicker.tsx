import { useEffect, useMemo, useRef, useState } from "react";
import { loadEmoji, recentEmoji, rememberEmoji, searchEmoji, type EmojiSet } from "../lib/emoji";

/** One icon per group for the tabs (same order as src/editor/emojiData.json). */
const GROUP_ICONS = ["😀", "👋", "🐻", "🍔", "✈️", "⚽", "💡", "❤️", "🏁"];

/**
 * The toolbar's emoji panel (desktop): search, recently used, then every group; the tabs jump to a group.
 * Picking keeps the panel open, so several can be added in a row; Esc or a click outside closes it.
 */
export default function EmojiPicker({ onPick }: { onPick: (char: string) => void }) {
  const [set, setSet] = useState<EmojiSet | null>(null);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState(recentEmoji);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    void loadEmoji().then((s) => alive && setSet(s));
    searchRef.current?.focus();
    return () => {
      alive = false;
    };
  }, []);

  const groups = useMemo(() => {
    if (!set) return [];
    return set.groups.map((name, i) => ({ name, emoji: set.emoji.filter((e) => e.group === i) }));
  }, [set]);
  const results = useMemo(() => (set && query.trim() ? searchEmoji(set, query, 120) : null), [set, query]);
  const nameOf = useMemo(() => new Map(set?.emoji.map((e) => [e.char, e.name]) ?? []), [set]);

  const pick = (char: string) => {
    rememberEmoji(char);
    setRecent(recentEmoji());
    onPick(char);
  };

  const cell = (char: string, name: string) => (
    <button
      key={char}
      type="button"
      className="ep-emoji"
      title={name}
      aria-label={name}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => pick(char)}
    >
      {char}
    </button>
  );

  const jump = (i: number) => {
    setQuery("");
    requestAnimationFrame(() => {
      gridRef.current?.querySelector(`[data-group="${i}"]`)?.scrollIntoView({ block: "start" });
    });
  };

  return (
    <div className="emoji-picker" onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
      <input
        ref={searchRef}
        className="emoji-search"
        placeholder="Search emoji"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && results?.[0]) {
            e.preventDefault();
            pick(results[0].char);
          }
        }}
      />
      <div className="emoji-tabs">
        {GROUP_ICONS.map((icon, i) => (
          <button key={i} type="button" className="emoji-tab" title={set?.groups[i]} onMouseDown={(e) => e.preventDefault()} onClick={() => jump(i)}>
            {icon}
          </button>
        ))}
      </div>
      <div className="emoji-grid-wrap" ref={gridRef}>
        {!set && <div className="emoji-empty">Loading…</div>}
        {results && (
          <>
            {results.length ? <div className="emoji-grid">{results.map((e) => cell(e.char, e.name))}</div> : <div className="emoji-empty">No emoji found</div>}
          </>
        )}
        {set && !results && (
          <>
            {recent.length > 0 && (
              <>
                <div className="emoji-group-name">Recently used</div>
                <div className="emoji-grid">{recent.map((c) => cell(c, nameOf.get(c) ?? c))}</div>
              </>
            )}
            {groups.map((g, i) => (
              <div key={g.name} data-group={i}>
                <div className="emoji-group-name">{g.name}</div>
                <div className="emoji-grid">{g.emoji.map((e) => cell(e.char, e.name))}</div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
