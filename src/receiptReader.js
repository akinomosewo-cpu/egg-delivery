// Reads the amount off a receipt photo, entirely on this device. No internet,
// no key and no cost.
//   Installed app: Google ML Kit. Its reader ships inside the app.
//   Website, or if ML Kit fails: the backup reader in public/ocr.
// Never throws and never hangs: worst case it answers { amount: null } and the
// amount the driver typed is used on its own.
import { registerPlugin } from "@capacitor/core";
import { parseReceiptText, parseReceiptStatus, parseReceiptRef } from "./receiptCheck";

const NOTHING = { amount: null, source: null, status: "unknown" };
const TextRecognition = registerPlugin("TextRecognition");
const hasMLKit = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.isPluginAvailable("TextRecognition"));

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

// ML Kit returns text in blocks, so a label and its amount on the same row can
// come back far apart. Put pieces at the same height back on one line.
export function rowsFromBlocks(result) {
  const lines = (result.blocks || []).flatMap((b) => b.lines || []).filter((l) => l.text && l.boundingBox);
  if (!lines.length) return result.text || "";
  const items = lines
    .map((l) => ({ text: l.text, left: l.boundingBox.left, mid: (l.boundingBox.top + l.boundingBox.bottom) / 2, h: l.boundingBox.bottom - l.boundingBox.top }))
    .sort((a, b) => a.mid - b.mid);
  const rows = [];
  for (const it of items) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].mid - it.mid) < Math.min(row[0].h, it.h) * 0.6) row.push(it);
    else rows.push([it]);
  }
  return rows.map((r) => r.sort((a, b) => a.left - b.left).map((i) => i.text).join("  ")).join("\n");
}

async function textFromMLKit(blob) {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const canvas = await toCanvas(blob, 2000);
  const path = `receipt_${Date.now()}.jpg`;
  const { uri } = await Filesystem.writeFile({ path, data: canvas.toDataURL("image/jpeg", 0.92).split(",")[1], directory: Directory.Cache });
  try {
    return rowsFromBlocks(await TextRecognition.processImage({ path: uri, script: "LATIN" }));
  } finally {
    Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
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

async function textFromBackup(blob) {
  const worker = await deadline(getWorker(), 25000);
  const { data } = await deadline(worker.recognize(await toCanvas(blob, 1600)), 25000);
  return data.text;
}

// Loads the backup reader ahead of time where it's the main one (the website)
export function warmUpReader() {
  if (!hasMLKit()) getWorker().catch((e) => console.warn("On-device reader not available:", e && e.message));
}

const understand = (text, due, source) => ({ amount: parseReceiptText(text, due), status: parseReceiptStatus(text), ref: parseReceiptRef(text), source });

export async function readReceipt(blob, { due }) {
  if (hasMLKit()) {
    try { return understand(await deadline(textFromMLKit(blob), 15000), due, "mlkit"); }
    catch (e) { console.warn("ML Kit failed, using the backup reader:", e && e.message); }
  }
  try { return understand(await textFromBackup(blob), due, "backup"); }
  catch (e) { console.warn("Backup reader failed:", e && e.message); return NOTHING; }
}
