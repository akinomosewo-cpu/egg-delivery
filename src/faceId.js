// Face ID (or Touch ID) for opening Admin on iPhone and iPad. The PIN always
// works too. Talks straight to the installed plugin, so on Android and the
// website every call here just answers "no".
import { registerPlugin } from "@capacitor/core";

const Native = registerPlugin("BiometricAuthNative");
const KEY = "adminFaceId"; // "on" | "no" (asked, said no) | nothing yet

const onIphone = () => {
  const cap = window.Capacitor;
  return !!(cap && cap.isNativePlatform && cap.isNativePlatform() && cap.getPlatform() === "ios" && cap.isPluginAvailable("BiometricAuthNative"));
};

export const faceIdChoice = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const setFaceIdChoice = (v) => { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } };

// "Face ID", "Touch ID", or null if this device can't do either
export async function faceIdName() {
  if (!onIphone()) return null;
  try {
    const r = await Native.checkBiometry();
    if (!r.isAvailable) return null;
    return Number(r.biometryType) === 2 ? "Face ID" : "Touch ID";
  } catch { return null; }
}

// true only when the phone itself confirms it
export async function askFaceId() {
  try {
    await Native.internalAuthenticate({ reason: "Open Admin", cancelTitle: "Use PIN", iosFallbackTitle: "", allowDeviceCredential: false });
    return true;
  } catch { return false; }
}
