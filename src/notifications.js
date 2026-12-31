// Push notifications for the installed apps. On the website this does nothing.
//   Android: Firebase, sent by the "notify" function.
//   iPhone:  straight through Apple, sent by the "notify-iphone" function.

import { supabase } from "./supabase";

const cap = () => (typeof window !== "undefined" && window.Capacitor) || null;
const isNative = () => !!(cap() && cap().isNativePlatform && cap().isNativePlatform());
export const isIphone = () => isNative() && cap().getPlatform() === "ios";

const ROLE = "pushRole";
const savedRole = () => { try { return JSON.parse(localStorage.getItem(ROLE) || "null"); } catch { return null; } };

let token = null;
let role = null; // { role: 'admin' } or { role: 'driver', driverId }

// What the admin sees under Manage: "asking" | "off" | "stuck" | "waiting" | "saving" | "on" | "failed"
let status = { state: "asking", detail: "" };
const watchers = new Set();
const setStatus = (state, detail = "") => {
  status = { state, detail };
  watchers.forEach((w) => w(status));
};
export const pushStatus = () => status;
export const watchPush = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };

async function saveToken() {
  if (!token || !role) return;
  setStatus("saving");
  const { error } = await supabase.from("device_tokens").upsert(
    { token, role: role.role, driver_id: role.driverId || null, updated_at: new Date().toISOString() },
    { onConflict: "token" }
  );
  if (error) {
    console.error("Could not save push token:", error);
    setStatus("failed", error.message);
  } else setStatus("on");
}

let stuckTimer = null;
async function register(Push) {
  setStatus("waiting");
  // iPhones answer within a second or two. No answer at all means the app was
  // built without the Mac setup step (scripts/ios-setup.mjs).
  clearTimeout(stuckTimer);
  stuckTimer = setTimeout(() => { if (!token) setStatus("stuck"); }, 15000);
  await Push.register();
}

export async function initNotifications() {
  if (!isNative()) return;
  role = role || savedRole();
  try {
    const { PushNotifications: Push } = await import("@capacitor/push-notifications");
    await Push.addListener("registration", (t) => {
      clearTimeout(stuckTimer);
      token = t.value;
      if (role) saveToken();
      else setStatus("waiting");
    });
    await Push.addListener("registrationError", (e) => {
      clearTimeout(stuckTimer);
      console.error("[notifications] registration error:", JSON.stringify(e));
      setStatus("failed", (e && e.error) || "Apple refused to register this phone.");
    });
    const allowed = await Push.requestPermissions();
    if (allowed.receive !== "granted") return setStatus("off");
    await register(Push);
    // Turned on or off in the phone's Settings while the app was in the background
    document.addEventListener("visibilitychange", async () => {
      if (document.hidden) return;
      const now = await Push.checkPermissions().catch(() => null);
      if (!now) return;
      if (now.receive !== "granted") setStatus("off");
      else if (status.state === "off" || status.state === "stuck") register(Push).catch((e) => setStatus("failed", e.message));
      else if (status.state === "failed" && token) saveToken();
    });
  } catch (e) {
    console.error("Push init failed:", e);
    setStatus("failed", e && e.message);
  }
}

const setRole = (r) => {
  role = r;
  try { localStorage.setItem(ROLE, JSON.stringify(r)); } catch { /* private mode */ }
  saveToken();
};

// Admin unlocked: this phone gets the admin alerts
export function tagAsAdmin() {
  if (isNative()) setRole({ role: "admin" });
}

// A driver picked their name: this phone belongs to that driver
export function tagAsDriver(driverId) {
  if (!isNative()) return;
  // The boss looking at a driver's screen on their own iPhone must not stop
  // getting the admin alerts
  if (isIphone() && (role || savedRole() || {}).role === "admin") return;
  setRole({ role: "driver", driverId });
}

// What went wrong, in words the admin can act on
const HELP = {
  NotSaved: "This phone isn't saved yet. Lock Admin, enter your PIN again, then retry.",
  NotAppleToken: "The app on this phone still has the old Firebase setup. Send Claude the AppDelegate.swift file from the Mac.",
  InvalidProviderToken: "Apple didn't accept the key. Check APNS_KEY, APNS_KEY_ID and APNS_TEAM_ID in Supabase.",
  TopicDisallowed: "The Apple key belongs to a different app or team.",
  BadTopic: "The app ID doesn't match. It should be com.cosng.eggdelivery.",
  DeviceTokenNotForTopic: "The app on this phone has a different app ID than com.cosng.eggdelivery.",
  BadDeviceToken: "Apple doesn't recognise this phone. Delete the app, install it again from TestFlight, and open Admin.",
  XcodeBuild: "This app was installed from Xcode. Your Apple key only works with TestFlight, so install it from there.",
  Unregistered: "Apple says the app was removed from this phone. Install it again from TestFlight.",
};

export async function sendTestPush() {
  if (!token) return { ok: false, message: "This phone hasn't registered yet." };
  const { data, error } = await supabase.functions.invoke("notify-iphone", { body: { test_token: token } });
  if (error) {
    const code = error.context && error.context.status;
    return { ok: false, message: code === 404 ? "The notify-iphone function isn't in Supabase yet." : code ? `Supabase answered with error ${code}. Check the notify-iphone function's logs.` : "Couldn't reach Supabase. Check your internet and try again." };
  }
  if (data && data.ok) return { ok: true, message: "Sent. It should pop up in a few seconds." };
  const reason = (data && data.reason) || "Unknown problem";
  return { ok: false, message: HELP[reason] || reason };
}
