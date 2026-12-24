import { useCallback, useEffect, useRef, useState } from "react";
import { engine, folderWrites, type DriveStatus } from "./engine";

/** Seconds after the last change to the Shed folder before syncing with Drive. */
const AFTER_CHANGE_MS = 8000;
const EVERY_MS = 5 * 60 * 1000;
/** Coming back to the window syncs, unless a sync finished this recently. */
const FOCUS_GAP_MS = 30 * 1000;

/**
 * Google Drive sync: runs when Shed starts, a few seconds after anything is
 * saved, on coming back to the window, and every few minutes. `onChanged`
 * runs when files came in from Drive, to read them into the app.
 */
export function useDrive(onChanged: () => void) {
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;
  const running = useRef(false);
  const again = useRef(false);
  const lastDone = useRef(0);

  const syncNow = useCallback(async () => {
    if (!statusRef.current?.connected) return;
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    setSyncing(true);
    try {
      const r = await engine.driveSync();
      setStatus(r.status);
      setError(null);
      if (r.downloaded || r.deleted) changedRef.current();
    } catch (e) {
      setError(String(e));
      // Signed out on Google's side: show it as not connected.
      if (String(e).includes("Connect again")) setStatus((s) => (s ? { ...s, connected: false } : s));
    } finally {
      running.current = false;
      lastDone.current = Date.now();
      setSyncing(false);
      if (again.current) {
        again.current = false;
        void syncNow();
      }
    }
  }, []);

  useEffect(() => {
    let soon = 0;
    engine
      .driveStatus()
      .then((s) => {
        setStatus(s);
        statusRef.current = s;
        void syncNow();
      })
      .catch(() => {});
    const onWrite = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void syncNow(), AFTER_CHANGE_MS);
    };
    const onFocus = () => {
      if (Date.now() - lastDone.current > FOCUS_GAP_MS) void syncNow();
    };
    folderWrites.add(onWrite);
    window.addEventListener("focus", onFocus);
    const every = window.setInterval(() => void syncNow(), EVERY_MS);
    return () => {
      folderWrites.delete(onWrite);
      window.removeEventListener("focus", onFocus);
      window.clearInterval(every);
      window.clearTimeout(soon);
    };
  }, [syncNow]);

  const connect = useCallback(async () => {
    setError(null);
    try {
      const s = await engine.driveConnect();
      setStatus(s);
      statusRef.current = s;
      await syncNow();
    } catch (e) {
      setError(String(e));
    }
  }, [syncNow]);

  const disconnect = useCallback(async () => {
    setStatus(await engine.driveDisconnect());
    setError(null);
  }, []);

  const setClient = useCallback(async (id: string, secret: string) => {
    const s = await engine.driveSetClient(id, secret);
    setStatus(s);
    statusRef.current = s;
    return s;
  }, []);

  return { status, syncing, error, syncNow, connect, disconnect, setClient };
}

/** "just now", "4 minutes ago", "at 14:05", for the last sync. */
export function syncedLabel(secs: number, now = Date.now()): string {
  if (!secs) return "not yet";
  const ago = Math.max(0, now / 1000 - secs);
  if (ago < 60) return "just now";
  if (ago < 3600) return `${Math.round(ago / 60)} min ago`;
  return `at ${new Date(secs * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
}
