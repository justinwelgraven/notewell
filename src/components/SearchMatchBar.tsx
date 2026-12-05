import { useEffect } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { searchMatches, searchStep } from "../editor/SearchHighlight";
import { Icon } from "./Icon";
import { kbd } from "../lib/keys";

/** "2 of 5" with up/down arrows over the note while searching; F3 / Ctrl+G = next, with Shift = previous. */
export default function SearchMatchBar({ editor }: { editor: Editor }) {
  const m = useEditorState({ editor, selector: ({ editor: ed }) => (ed ? searchMatches(ed.state) : { current: -1, total: 0 }) });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "F3" || (mod && e.key.toLowerCase() === "g")) {
        e.preventDefault();
        searchStep(editor, e.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editor]);
  return (
    <div className="ep-matchbar" role="status">
      <span>{m.total ? `${m.current + 1} of ${m.total}` : "No matches in this note"}</span>
      {m.total > 1 && (
        <>
          <button className="ep-icon-btn" title={`Previous match (${kbd("Shift+F3")})`} onMouseDown={(e) => e.preventDefault()} onClick={() => searchStep(editor, -1)}>
            <Icon name="chevronUp" size={15} />
          </button>
          <button className="ep-icon-btn" title={`Next match (F3)`} onMouseDown={(e) => e.preventDefault()} onClick={() => searchStep(editor, 1)}>
            <Icon name="chevronDown" size={15} />
          </button>
        </>
      )}
    </div>
  );
}
