import { invoke } from "@tauri-apps/api/core";
import { initRegion, type NativeRegion } from "./lib/regional";
import { setLocale } from "./locale";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppBoundary } from "./AppBoundary";
import { applyAppearance } from "./theme";

applyAppearance("sky", "system");

// WebView2 supplies browser commands (including Print and Share) on right-click.
// Leave the native text-editing menu available in fields and notes.
document.addEventListener("contextmenu", (event) => {
  const target = event.target;
  if (target instanceof Element && target.closest(
    'textarea, input:not([type]), input:is([type=text],[type=search]), [contenteditable=true]',
  )) return;
  event.preventDefault();
});
document.addEventListener("keydown", (event) => {
  if (event.ctrlKey && (event.code === "KeyP" || event.key.toLowerCase() === "p")) {
    event.preventDefault();
  }
}, true);

async function mount() {
  const info = await invoke<NativeRegion>("regional_defaults").catch(() => undefined);
  initRegion(info);
  setLocale("system");
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <AppBoundary>
        <App />
      </AppBoundary>
    </React.StrictMode>,
  );
}
void mount();
