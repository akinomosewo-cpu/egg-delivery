import { CapacitorUpdater } from '@capgo/capacitor-updater';

CapacitorUpdater.notifyAppReady();
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import TrackingPage from "./TrackingPage.jsx";
import "./index.css";
import { initNotifications } from "./notifications";
import { loadAdminTabs } from "./adminTabs";

const isNativeApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
if ("serviceWorker" in navigator) {
  if (isNativeApp) {
    // The installed app already has all its files on the device. A saved web
    // copy could only show an old version after an update, so remove it.
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
  } else {
    window.addEventListener("load", async () => {
      try {
        await navigator.serviceWorker.register("/sw.js");
        const reg = await navigator.serviceWorker.ready;
        // Load the on-device receipt reader's code too, then save everything
        await Promise.all([import("tesseract.js"), loadAdminTabs()]).catch(() => {});
        const urls = performance.getEntriesByType("resource").map((r) => r.name).filter((u) => u.startsWith(window.location.origin) && !u.includes("/api/"));
        reg.active.postMessage({ type: "save-for-offline", urls });
      } catch (err) {
        console.error("SW registration failed:", err);
      }
    });
  }
}

// Once the app is open and idle, get the admin screens ready so they open at once
setTimeout(() => loadAdminTabs().catch(() => {}), 2500);
// The website was updated while this page was open: its old files are gone, reload
window.addEventListener("vite:preloadError", (e) => {
  if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem("reloadedAt") || 0) < 60000) return;
  e.preventDefault();
  sessionStorage.setItem("reloadedAt", String(Date.now()));
  window.location.reload();
});

initNotifications();

// Simple path-based routing — no router library needed.
// /track/<delivery-id> shows the public tracking page; everything else
// shows the normal app (Admin/Driver).
const trackMatch = window.location.pathname.match(/^\/track\/([a-zA-Z0-9-]+)/);

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {trackMatch ? <TrackingPage deliveryId={trackMatch[1]} /> : <App />}
  </React.StrictMode>
);

// Explicitly tell the boot-splash we're actually ready, rather than making
// it guess by watching for DOM changes — that inference was reliable on
// Android/web but noticeably slower on iOS's browser engine.
requestAnimationFrame(() => {
  if (window.__appBooted) window.__appBooted();
});
