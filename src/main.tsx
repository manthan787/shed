import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import App from "./App";
import "./styles.css";

async function start() {
  let demoPath: string | undefined;
  // Outside Tauri (plain `pnpm dev` in a browser), use the mocked engine.
  if (import.meta.env.DEV && !isTauri()) {
    const mock = await import("./lib/browserMock");
    mock.installBrowserMock();
    const params = new URLSearchParams(location.search);
    if (params.has("demo")) demoPath = mock.seedDemo();
    if (params.has("chord")) mock.holdDemoChord();
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App initialPath={demoPath} />
    </StrictMode>,
  );
}

start();
