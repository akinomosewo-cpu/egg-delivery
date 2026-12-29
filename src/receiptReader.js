// Reads the amount off a receipt photo.
//   With signal:    AI on the server (api/read-receipt.js)
//   Without signal: text reading on the device itself, using files that ship
//                   inside the app (public/ocr) — no internet needed at all.
// Never throws and never hangs: worst case it answers { amount: null } and the
// amount the driver typed is used on its own.
import { parseReceiptText } from "./receiptCheck";

const NOTHING = { amount: null, source: null, isReceipt: true, status: "unknown" };

const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const API_BASE = import.meta.env.VITE_API_BASE || (isNative() ? "https://egg-delivery-nu.vercel.app" : "");

const deadline = (promise, ms) =>
  Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), ms))]);

async function toCanvas(blob, maxSide) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readWithAI(blob, deliveryId) {
  const canvas = await toCanvas(blob, 1400);
  const image = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${API_BASE}/api/read-receipt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_ANON_KEY },
      body: JSON.stringify({ image, deliveryId }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`AI reader answered ${res.status}`);
    const out = await res.json();
    return { amount: out.amount || null, source: "ai", isReceipt: out.isReceipt !== false, status: out.status || "unknown" };
  } finally {
    clearTimeout(timer);
  }
}

// Tiny wasm program that only validates on browsers with SIMD support
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

let workerPromise = null;
function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      const base = new URL("/ocr/", window.location.href).href;
      const core = WebAssembly.validate(SIMD_TEST) ? "tesseract-core-simd-lstm.wasm.js" : "tesseract-core-lstm.wasm.js";
      return createWorker("eng", 1, {
        workerPath: `${base}worker.min.js`,
        corePath: `${base}${core}`,
        langPath: base.replace(/\/$/, ""),
        gzip: false,
        workerBlobURL: false,
        errorHandler: (e) => console.warn("Receipt reader:", e),
      });
    })().catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
}

// Loads the on-device reader ahead of time so the first receipt is quick
export function warmUpReader() {
  getWorker().catch((e) => console.warn("On-device reader not available:", e && e.message));
}

export async function readOnDevice(blob, due) {
  const worker = await deadline(getWorker(), 25000);
  const canvas = await toCanvas(blob, 1600);
  const { data } = await deadline(worker.recognize(canvas), 25000);
  return { ...NOTHING, amount: parseReceiptText(data.text, due), source: "device" };
}

export async function readReceipt(blob, { deliveryId, due }) {
  if (navigator.onLine) {
    try { return await readWithAI(blob, deliveryId); }
    catch (e) { console.warn("AI reading unavailable, reading on device:", e.message); }
  }
  try { return await readOnDevice(blob, due); }
  catch (e) { console.warn("On-device reading failed:", e && e.message); return NOTHING; }
}
