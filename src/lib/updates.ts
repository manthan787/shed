/**
 * Update checks through Tauri's updater: GitHub Releases' latest.json,
 * signed with the project's key. Installing replaces the app only; settings,
 * songs, takes (WebKit storage) and licks (~/Music/Shed) stay where they are.
 */
import { isTauri } from "@tauri-apps/api/core";

export interface AvailableUpdate {
  version: string;
  notes: string;
  /** Download, install and restart. Reports progress from 0 to 1. */
  install: (onProgress: (fraction: number | null) => void) => Promise<void>;
}

export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  if (!isTauri() || import.meta.env.DEV) return null;
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    notes: update.body ?? "",
    install: async (onProgress) => {
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") {
          done += e.data.chunkLength;
          onProgress(total ? done / total : null);
        } else if (e.event === "Finished") onProgress(1);
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
  };
}

export async function appVersion(): Promise<string> {
  if (!isTauri()) return "dev";
  const { getVersion } = await import("@tauri-apps/api/app");
  return getVersion();
}
