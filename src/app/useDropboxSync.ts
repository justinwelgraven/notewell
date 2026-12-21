/**
 * The Dropbox connection and the sync engine (src/sync), and what the sidebar shows about them.
 */
import { useEffect, useRef, useState } from "react";
import type { AppData } from "../types";
import { isTauri } from "../lib/storage";
import { SyncEngine, type SyncStatus } from "../sync/engine";
import {
  completeWebSignIn,
  connectDropbox,
  disconnectDropbox,
  dropboxStatus,
  finishWebSignInWithCode,
  NEEDS_CODE,
  pendingCodeSignIn,
  restoreWebAuth,
  type DropboxStatus } from "../sync/dropbox";
import type { SyncUi } from "./types";
import type { Dispatch, RefObject, SetStateAction } from "react";

interface Ctx {
  data: AppData | null;
  dataRef: RefObject<AppData | null>;
  setData: Dispatch<SetStateAction<AppData | null>>;
  bumpRev: (ids: string[]) => void;
}

export function useDropboxSync(ctx: Ctx) {
  const { data, dataRef, setData, bumpRev } = ctx;
  // ---- Dropbox sync ----
  const [dbx, setDbx] = useState<DropboxStatus>({ connected: false, account: null, app_key: null });
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [connecting, setConnecting] = useState(false);
  // Web (Home Screen app): a Dropbox sign-in waiting for its code — also after iOS restarted the app.
  const [awaitingCode, setAwaitingCode] = useState(() => !isTauri && !!pendingCodeSignIn());
  const [syncError, setSyncError] = useState<string | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);

  useEffect(() => {
    // Web: if we just came back from Dropbox's sign-in page, finish connecting first.
    (isTauri ? Promise.resolve(null) : restoreWebAuth().then(() => completeWebSignIn()))
      .catch((e) => setSyncError(String(e)))
      .then(() => dropboxStatus())
      .then(setDbx)
      .catch(() => {});
  }, []);

  const loaded = !!data;
  useEffect(() => {
    if (!loaded || !dbx.connected) return;
    const engine = new SyncEngine(
      () => dataRef.current,
      (fn) => setData((d) => (d ? fn(d) : d)),
      setSyncStatus,
      // Show the new version in an open editor when its note was changed on another device.
      bumpRev,
    );
    engineRef.current = engine;
    engine.start();
    return () => {
      engine.stop();
      engineRef.current = null;
    };
  }, [loaded, dbx.connected]);

  useEffect(() => {
    engineRef.current?.schedulePush();
  }, [data]);

  const syncUi: SyncUi = {
    dropbox: dbx,
    status: syncStatus,
    connecting,
    awaitingCode,
    error: syncError,
    connect: (appKey) => {
      setConnecting(true);
      setSyncError(null);
      connectDropbox(appKey.trim())
        .then(async (result) => {
          if (result === NEEDS_CODE) setAwaitingCode(true);
          else setDbx(await dropboxStatus());
        })
        .catch((e) => setSyncError(String(e)))
        .finally(() => setConnecting(false));
    },
    submitCode: (code) => {
      setConnecting(true);
      setSyncError(null);
      finishWebSignInWithCode(code)
        .then(async () => {
          setAwaitingCode(false);
          setDbx(await dropboxStatus());
        })
        .catch((e) => setSyncError(String(e)))
        .finally(() => setConnecting(false));
    },
    disconnect: () => {
      disconnectDropbox()
        .catch(() => {})
        .then(() => {
          // Forget sync bookkeeping; reconnecting starts a fresh, safe merge.
          setData((d) => (d ? { ...d, sync: undefined } : d));
          setSyncStatus(null);
          setDbx({ connected: false, account: null, app_key: dbx.app_key });
        });
    },
    syncNow: () => engineRef.current?.syncNow(),
  };
  return { dbx, syncStatus, syncUi, engineRef, loaded, connecting, awaitingCode, setAwaitingCode, syncError, setSyncError };
}
