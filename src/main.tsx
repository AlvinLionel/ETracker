import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./App.css";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";

declare global {
  interface Window {
    ETrackerWindowInsets?: { readCssInsets: () => string };
  }
}

function syncAndroidWindowInsets() {
  const bridge = window.ETrackerWindowInsets;
  if (!bridge) return;
  try {
    const [top, right, bottom, left] = JSON.parse(bridge.readCssInsets()) as number[];
    const root = document.documentElement;
    root.style.setProperty("--native-safe-area-inset-top", `${top}px`);
    root.style.setProperty("--native-safe-area-inset-right", `${right}px`);
    root.style.setProperty("--native-safe-area-inset-bottom", `${bottom}px`);
    root.style.setProperty("--native-safe-area-inset-left", `${left}px`);
  } catch {
    // Keep the CSS env() fallback if the native bridge is unavailable.
  }
}

syncAndroidWindowInsets();
window.addEventListener("etracker-window-insets", syncAndroidWindowInsets);
window.addEventListener("orientationchange", syncAndroidWindowInsets);
window.setTimeout(syncAndroidWindowInsets, 250);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
