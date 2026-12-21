/**
 * Settings → backup, export and restore.
 */
import type { AppData } from "../types";
import { isTauri } from "../lib/storage";
import { saveFile } from "../lib/storage";
import { makeBackup, makeMarkdown, restoreBackup } from "../lib/backup";
import type { BackupUi } from "../components/Sidebar";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Toast } from "./types";

interface Ctx {
  dataRef: RefObject<AppData | null>;
  setData: Dispatch<SetStateAction<AppData | null>>;
  saveNow: () => Promise<void>;
  bumpRev: (ids: string[]) => void;
  setToast: (t: Toast | null) => void;
}

export function backupActions(ctx: Ctx) {
  const { dataRef, setData, saveNow, bumpRev, setToast } = ctx;
  // ---- Backup & export ----
  const backupUi: BackupUi = {
    exportBackup: async () => {
      try {
        await saveNow();
        const { name, content, missing } = await makeBackup(dataRef.current!);
        const path = await saveFile(name, content, "application/json");
        const without = missing ? ` Not included: ${missing} picture${missing === 1 ? "" : "s"} or file${missing === 1 ? "" : "s"} that couldn't be downloaded.` : "";
        if (path || without) setToast({ text: `Backup saved${path ? ` to ${path}` : ""}.${without}` });
      } catch (e) {
        setToast({ text: `Backup failed: ${String(e).slice(0, 120)}` });
      }
    },
    exportMarkdown: async () => {
      try {
        await saveNow();
        const { name, content } = makeMarkdown(dataRef.current!);
        const path = await saveFile(name, content, "text/markdown");
        if (path) setToast({ text: `Exported to ${path}` });
      } catch (e) {
        setToast({ text: `Export failed: ${String(e).slice(0, 120)}` });
      }
    },
    showDailyBackups: isTauri
      ? async () => {
          try {
            const { invoke } = await import("@tauri-apps/api/core");
            const dir = await invoke<string>("backups_folder");
            const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
            await revealItemInDir(dir);
          } catch (e) {
            setToast({ text: `Couldn't open the backups folder: ${String(e).slice(0, 100)}` });
          }
        }
      : undefined,
    restore: async (file) => {
      try {
        await saveNow();
        const r = await restoreBackup(dataRef.current!, await file.text());
        setData(r.data);
        bumpRev(r.data.notes.map((n) => n.id));
        setToast({ text: `Restored: ${r.added} notes added, ${r.updated} updated` });
      } catch (e) {
        setToast({ text: String(e instanceof Error ? e.message : e).slice(0, 140) });
      }
    },
  };
  return backupUi;
}
