import type { Note, Notebook } from "../types";
import { kbd } from "../lib/keys";
import { Icon } from "./Icon";
import { NotePicker } from "./QuickSwitcher";

interface Props {
  notes: Note[];
  notebooks: Notebook[];
  onOpen: (id: string) => void;
  onNewNote: () => void;
  onClose: () => void;
}

/** Desktop: an empty tab ("+"): open an existing note in it, or start a new one. A click in the note list works too. */
export default function NewTab({ notes, notebooks, onOpen, onNewNote, onClose }: Props) {
  return (
    <section className="editor-pane new-tab" aria-label="New tab">
      <div className="new-tab-inner">
        <button className="btn btn-primary" onClick={onNewNote} title={`New note (${kbd("Ctrl+N")})`}>
          <Icon name="plus" size={16} /> New note
        </button>
        <div className="new-tab-pick">
          <NotePicker notes={notes} notebooks={notebooks} currentId={null} onOpen={onOpen} onClose={onClose} />
        </div>
      </div>
    </section>
  );
}
