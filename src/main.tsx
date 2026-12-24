import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import App from "./App";
import "./styles.css";

async function start() {
  let demoPath: string | undefined;
  const params = new URLSearchParams(location.search);
  // Outside Tauri (plain `pnpm dev` in a browser), use the mocked engine.
  if (import.meta.env.DEV && !isTauri()) {
    const mock = await import("./lib/browserMock");
    mock.installBrowserMock();
    if (params.has("demo")) demoPath = mock.seedDemo({ takes: params.has("takes"), practice: params.has("practice"), chords: params.has("chords"), voicings: params.has("voicings"), grid: params.has("nogrid") ? false : undefined });
    if (params.has("songs")) mock.seedSongs();
    if (params.has("chord")) mock.holdDemoChord();
    // A taller lead sheet, for previews of piano scores.
    const sheetH = Number(params.get("sheeth"));
    if (sheetH) localStorage.setItem("shed:settings", JSON.stringify({ ...JSON.parse(localStorage.getItem("shed:settings") ?? "{}"), sheetHeight: sheetH }));
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App
        initialPath={demoPath}
        preview={import.meta.env.DEV ? { library: params.has("library"), view: params.get("view") ?? undefined, lick: params.get("lick") ?? undefined, sheet: params.has("sheet"), clipActive: params.has("active"), practice: params.has("panel") } : undefined}
      />
    </StrictMode>,
  );
}

start();
