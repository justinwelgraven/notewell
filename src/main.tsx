import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import QuickNote from "./components/QuickNote";
import NoteWindow from "./components/NoteWindow";
import { noteWindowId } from "./lib/noteWindow";
import ErrorBoundary from "./components/ErrorBoundary";
import { isNativeIOS, isQuickWindow, isTauri } from "./lib/storage";
import { trackVisibleViewport } from "./lib/viewport";

// iPhone app: styles that differ from the Safari / Home Screen version (status bar, bounce, …).
if (isNativeIOS) document.documentElement.classList.add("native-ios");

// Web version: keep the app sized to the visible screen (iPhone keyboard, rotation, folding).
if (!isTauri) trackVisibleViewport();

// Web version: cache the app so it opens offline (not needed in the desktop app).
// (Not in the iPhone app: its files are inside the app, and updates come through AltStore.)
if (!isTauri && !isNativeIOS && import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
import "./lib/prefs"; // applies light/dark theme
import { installTooltips } from "./lib/tooltips";
import "./styles.css";

installTooltips();
// A file dropped outside a note must not open in the app window (it would replace the app).
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => {
    if (e.dataTransfer?.types.includes("Files") && !e.defaultPrevented) e.preventDefault();
  });
} // desktop: quick tooltips with shortcuts (the Mac app shows none of its own)

const noteWindow = noteWindowId();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary scope="app">{isQuickWindow() ? <QuickNote /> : noteWindow ? <NoteWindow id={noteWindow} /> : <App />}</ErrorBoundary>
  </StrictMode>,
);
