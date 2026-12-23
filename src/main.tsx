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
    if (new URLSearchParams(location.search).has("demo")) demoPath = mock.seedDemo();
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App initialPath={demoPath} />
    </StrictMode>,
  );
}

start();
