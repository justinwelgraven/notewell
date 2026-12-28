import type { DropboxStatus } from "../sync/dropbox";
import type { SyncStatus } from "../sync/engine";

/** A short message at the bottom; `undo` is its button (labelled "Undo", or `actionLabel`). */
export interface Toast {
  text: string;
  undo?: () => void;
  actionLabel?: string;
}

/** Small questions asked in a dialog (AppDialogs.tsx). */
export type Dialog =
  | { kind: "newNotebook" }
  | { kind: "renameNotebook"; id: string }
  | { kind: "deleteNotebook"; id: string }
  | { kind: "deleteNote"; id: string }
  | { kind: "emptyTrash" }
  | { kind: "stackNotebook"; id: string }
  | { kind: "renameStack"; stack: string }
  | { kind: "renameTag"; tag: string }
  | { kind: "deleteTag"; tag: string };

/** What the sidebar shows and does about Dropbox. */
export interface SyncUi {
  dropbox: DropboxStatus;
  status: SyncStatus | null;
  connecting: boolean;
  /** iPhone Home Screen app: waiting for the code Dropbox shows. */
  awaitingCode: boolean;
  submitCode: (code: string) => void;
  error: string | null;
  connect: (appKey: string) => void;
  disconnect: () => void;
  syncNow: () => void;
}

/** Backup and export (Settings → Backup & export). */
export interface BackupUi {
  exportBackup: () => void;
  exportMarkdown: () => void;
  restore: (file: File) => void;
  /** Desktop: opens the folder with the automatic daily backups. */
  showDailyBackups?: () => void;
}
