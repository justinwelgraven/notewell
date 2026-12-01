import { useEffect } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { NativeSpell, nativeSpellcheck } from "../editor/NativeSpell";
import { isMac } from "../lib/keys";

/**
 * The note field in the review screen: plain text, but a small editor (not a text box) so it gets
 * the same English + Dutch spell check as notes — on Windows Notewell's own check (NativeSpell, with
 * right-click suggestions); on Mac/iPhone the system checker, which detects the language itself.
 * Enter saves & goes to the next link (handled by the review screen); Shift+Enter starts a new line.
 */
export default function ReviewNoteField({
  onChange,
  placeholder,
  onEditor,
}: {
  onChange: (text: string) => void;
  placeholder: string;
  /** Gives the review screen the editor, so "Mark moment" can add a line. */
  onEditor?: (editor: Editor | null) => void;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        listKeymap: false,
        codeBlock: false,
        horizontalRule: false,
        bold: false,
        italic: false,
        strike: false,
        code: false,
        underline: false,
        link: false,
        dropcursor: false,
        gapcursor: false,
        trailingNode: false,
      }),
      Placeholder.configure({ placeholder }),
      NativeSpell,
    ],
    editorProps: {
      attributes: {
        class: "review-note-editor",
        spellcheck: nativeSpellcheck ? "false" : "true",
        ...(isMac ? { lang: "" } : {}),
        "aria-label": "Note",
      },
      // Enter alone is "Save & next" (the review screen listens for it); don't add a line here.
      handleKeyDown: (_view, e) => e.key === "Enter" && !e.shiftKey,
    },
    onUpdate: ({ editor: ed }) => onChange(ed.getText({ blockSeparator: "\n" })),
  });
  useEffect(() => {
    onEditor?.(editor);
    return () => onEditor?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  return (
    <div className="review-note" onMouseDown={(e) => {
      // Clicking the empty part of the box puts the cursor in the text.
      if (e.target === e.currentTarget && editor) {
        e.preventDefault();
        editor.commands.focus("end");
      }
    }}>
      <EditorContent editor={editor} />
    </div>
  );
}
