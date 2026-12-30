import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  {
    global: {
      // Tells the app the moment a request can't get through, so the "No signal"
      // banner is right even when the phone shows full bars. A request stuck for
      // 30 seconds is cancelled for real, so it can't keep using a weak connection.
      fetch: async (url, opts = {}) => {
        const ctrl = new AbortController();
        if (opts.signal) opts.signal.addEventListener("abort", () => ctrl.abort());
        let late = false;
        const timer = setTimeout(() => { late = true; ctrl.abort(); }, 30000);
        try {
          return await fetch(url, { ...opts, signal: ctrl.signal });
        } catch (e) {
          if (late || !e || e.name !== "AbortError") window.dispatchEvent(new Event("server-unreachable"));
          throw late ? new TypeError("network timeout") : e;
        } finally {
          clearTimeout(timer);
        }
      },
    },
  }
);

// Today's date as YYYY-MM-DD in local time
export const today = () => new Date().toLocaleDateString("en-CA");

// Calculate total storage used in the photo/video bucket by summing real file sizes.
// (The anon key can't read Supabase's billing API, so this adds it up directly —
// accurate, just calculated here instead of pulled from a dashboard.)
export async function getStorageUsage() {
  let totalBytes = 0;
  let fileCount = 0;
  const { data: rootItems, error } = await supabase.storage.from("delivery-photos").list("", { limit: 1000 });
  if (error) throw error;
  for (const item of rootItems || []) {
    if (item.id === null) {
      // it's a date folder — list what's inside it
      const { data: files } = await supabase.storage.from("delivery-photos").list(item.name, { limit: 1000 });
      for (const f of files || []) {
        totalBytes += (f.metadata && f.metadata.size) || 0;
        fileCount++;
      }
    } else {
      totalBytes += (item.metadata && item.metadata.size) || 0;
      fileCount++;
    }
  }
  return { totalBytes, fileCount };
}

export async function logEvent({ driver_id, customer_id = null, delivery_id = null, event_type, detail = null }) {
  const { error } = await supabase.from("delivery_events").insert({ driver_id, customer_id, delivery_id, event_type, detail, event_date: today() });
  if (error) console.error("logEvent failed:", error.message);
}

// ---- Browser notifications (fires only while the admin has this tab open) ----
export function requestNotificationPermission() {
  if (typeof Notification === "undefined") return;
  if (Notification.permission === "default") {
    Notification.requestPermission();
  }
}

export function notify(title, body) {
  if (typeof Notification === "undefined") return;
  if (Notification.permission === "granted") {
    try {
      new Notification(title, { body, icon: "/favicon.svg" });
    } catch (e) {
      console.error("Notification failed:", e);
    }
  }
}

