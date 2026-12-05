import { useEditorState, type Editor } from "@tiptap/react";

/** "1,234 words" in the note's footer; while text is selected: "52 of 1,234 words". Hover: characters too. */

function count(text: string): { words: number; chars: number } {
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu)?.length ?? 0;
  return { words, chars: text.replace(/\s/g, "").length };
}

export default function WordCount({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed) return null;
      const { doc, selection } = ed.state;
      const all = count(doc.textBetween(0, doc.content.size, "\n", " "));
      const sel = selection.empty ? null : count(doc.textBetween(selection.from, selection.to, "\n", " "));
      return { all, sel };
    },
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  if (!s) return null;
  const n = (x: number) => x.toLocaleString();
  const label = s.sel && s.sel.words ? `${n(s.sel.words)} of ${n(s.all.words)} words` : `${n(s.all.words)} word${s.all.words === 1 ? "" : "s"}`;
  const chars = s.sel && s.sel.words ? `${n(s.sel.chars)} of ${n(s.all.chars)} characters (no spaces)` : `${n(s.all.chars)} characters (no spaces)`;
  return (
    <span className="ep-words" title={chars}>
      {label}
    </span>
  );
}
