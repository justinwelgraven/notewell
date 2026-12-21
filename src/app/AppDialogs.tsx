/**
 * The small question dialogs: names for notebooks, stacks and tags, and "are you sure?" before deleting.
 */
import type { AppData, View } from "../types";
import { ConfirmDialog, PromptDialog } from "../components/Menu";
import { removeNotes } from "../sync/merge";
import { deleteTag, renameStack, renameTag, setNotebookStack, stacksOf } from "../lib/organize";
import type { Dispatch, SetStateAction } from "react";
import type { Dialog } from "./types";

interface Props {
  dialog: Dialog | null;
  setDialog: (d: Dialog | null) => void;
  data: AppData;
  setData: Dispatch<SetStateAction<AppData | null>>;
  view: View;
  setView: (v: View) => void;
  allTags: string[];
  nbName: (id: string) => string;
  bumpRev: (ids: string[]) => void;
  createNotebook: (name: string) => void;
  renameNotebook: (id: string, name: string) => void;
  deleteNotebook: (id: string) => void;
}

export default function AppDialogs({ dialog, setDialog, data, setData, view, setView, allTags, nbName, bumpRev, createNotebook, renameNotebook, deleteNotebook }: Props) {
  return (
    <>
      {dialog?.kind === "newNotebook" && (
        <PromptDialog
          title="Create new notebook"
          label="Name"
          placeholder="Notebook name"
          confirmText="Create"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => { setDialog(null); createNotebook(name); }}
        />
      )}
      {dialog?.kind === "renameNotebook" && (
        <PromptDialog
          title="Rename notebook"
          label="Name"
          initial={nbName(dialog.id)}
          confirmText="Rename"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            setDialog(null);
            renameNotebook(dialog.id, name);
          }}
        />
      )}
      {dialog?.kind === "deleteNotebook" &&
        (data.notebooks.length <= 1 ? (
          <ConfirmDialog
            title="Can't delete notebook"
            message="You need at least one notebook. Create another notebook first."
            confirmText="OK"
            onCancel={() => setDialog(null)}
            onConfirm={() => setDialog(null)}
          />
        ) : (
          <ConfirmDialog
            title={`Delete “${nbName(dialog.id)}”?`}
            message="The notes in this notebook will be moved to Trash, where you can still restore them."
            confirmText="Delete notebook"
            onCancel={() => setDialog(null)}
            onConfirm={() => { deleteNotebook(dialog.id); setDialog(null); }}
          />
        ))}
      {dialog?.kind === "deleteNote" && (
        <ConfirmDialog
          title="Delete note permanently?"
          message="This note will be deleted forever. This can't be undone."
          confirmText="Delete permanently"
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            const id = dialog.id;
            setData((d) => d && removeNotes(d, [id]));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "stackNotebook" && (
        <PromptDialog
          title={`Add “${nbName(dialog.id)}” to a stack`}
          label="Stack name (pick an existing one or type a new name)"
          placeholder="e.g. Work"
          initial={data.notebooks.find((nb) => nb.id === dialog.id)?.stack ?? ""}
          suggestions={stacksOf(data)}
          confirmText="Add to stack"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            setData((d) => d && setNotebookStack(d, dialog.id, name));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "renameStack" && (
        <PromptDialog
          title="Rename stack"
          label="Name"
          initial={dialog.stack}
          confirmText="Rename"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            setData((d) => d && renameStack(d, dialog.stack, name));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "renameTag" && (
        <PromptDialog
          title={`Rename tag “${dialog.tag}”`}
          label="New name (an existing tag's name merges the two)"
          initial={dialog.tag}
          suggestions={allTags.filter((t) => t !== dialog.tag)}
          confirmText="Rename"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            window.dispatchEvent(new Event("notewell:flush-editor"));
            const to = name.replace(/^#/, "").trim();
            setTimeout(() => {
              setData((d) => d && renameTag(d, dialog.tag, to));
              bumpRev(data.notes.filter((n) => n.tags.includes(dialog.tag)).map((n) => n.id));
              if (view.kind === "tag" && view.tag === dialog.tag) setView({ kind: "tag", tag: to });
            }, 40);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "deleteTag" && (
        <ConfirmDialog
          title={`Delete tag “${dialog.tag}”?`}
          message="The tag is removed from every note. The notes themselves stay; a #tag in the text becomes plain text."
          confirmText="Delete tag"
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            window.dispatchEvent(new Event("notewell:flush-editor"));
            setTimeout(() => {
              setData((d) => d && deleteTag(d, dialog.tag));
              bumpRev(data.notes.filter((n) => n.tags.includes(dialog.tag)).map((n) => n.id));
              if (view.kind === "tag" && view.tag === dialog.tag) setView({ kind: "all" });
            }, 40);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "emptyTrash" && (
        <ConfirmDialog
          title="Empty Trash?"
          message="All notes in Trash will be deleted forever. This can't be undone."
          confirmText="Empty Trash"
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setData((d) => d && removeNotes(d, d.notes.filter((n) => n.trashedAt !== null).map((n) => n.id)));
            setDialog(null);
          }}
        />
      )}
    </>
  );
}
