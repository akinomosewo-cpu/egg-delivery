// Reads the amount off a receipt photo, entirely on this device. No internet,
// no key and no cost.
//   Installed app: Google ML Kit. Its reader ships inside the app.
//   Website, or if ML Kit fails: the backup reader in public/ocr.
// Never throws and never hangs: worst case it answers { amount: null } and the
// amount the driver typed is used on its own.
import { registerPlugin } from "@capacitor/core";
import { amountsInLine, countVotes, mergeReadings, parseReceiptText, parseReceiptStatus, parseReceiptRefs } from "./receiptCheck";
import { openPhoto, resize, turn, evenOut, closeUp, photoQuality } from "./photoCleaner";

const NOTHING = { amount: null, sure: false, seen: [], refs: [], source: null, status: "unknown" };
const TextRecognition = registerPlugin("TextRecognition");
const hasMLKit = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.isPluginAvailable("TextRecognition"));

const deadline = (promise, ms) =>
  Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), ms))]);

// A label and its amount on the same row can come back far apart. Put pieces at
// the same height back on one line. Each piece: { text, left, top, right, bottom }
export function rowsFrom(pieces) {
  const mid = (p) => (p.top + p.bottom) / 2;
  const tall = (p) => p.bottom - p.top;
  const rows = [];
  for (const p of [...pieces].sort((a, b) => mid(a) - mid(b))) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(mid(row[0]) - mid(p)) < Math.min(tall(row[0]), tall(p)) * 0.6) row.push(p);
    else rows.push([p]);
  }
  return rows.map((r) => r.sort((a, b) => a.left - b.left).map((p) => p.text).join("  ")).join("\n");
}

let photoNumber = 0;
async function mlkitPieces(canvas) {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const path = `receipt_${Date.now()}_${++photoNumber}.jpg`;
  const { uri } = await Filesystem.writeFile({ path, data: canvas.toDataURL("image/jpeg", 0.92).split(",")[1], directory: Directory.Cache });
  try {
    const result = await TextRecognition.processImage({ path: uri, script: "LATIN" });
    return (result.blocks || []).flatMap((b) => b.lines || []).filter((l) => l.text && l.boundingBox).map((l) => ({ text: l.text, ...l.boundingBox, slope: 0 }));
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

// Page modes: 11 = words scattered anywhere, 7 = one single line
async function backupPieces(canvas, oneLine) {
  const worker = await deadline(getWorker(), 25000);
  await worker.setParameters({ tessedit_pageseg_mode: oneLine ? "7" : "11" });
  const { data } = await deadline(worker.recognize(canvas, {}, { text: true, blocks: true }), 25000);
  return (data.blocks || []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).filter((l) => l.text.trim()).map((l) => ({
    text: l.text.trim(), left: l.bbox.x0, top: l.bbox.y0, right: l.bbox.x1, bottom: l.bbox.y1,
    slope: (l.baseline.y1 - l.baseline.y0) / Math.max(1, l.baseline.x1 - l.baseline.x0),
  }));
}

// Loads the backup reader ahead of time where it's the main one (the website)
export function warmUpReader() {
  if (!hasMLKit()) getWorker().catch((e) => console.warn("On-device reader not available:", e && e.message));
}

const smaller = (photo) => resize(photo, photo.width * 0.7, photo.height * 0.7);
const shade = (photo) => evenOut(resize(photo, photo.width, photo.height), Math.round(photo.width / 24), 0.6);
const LOOKS = [36, 48, 64].flatMap((size) => [0, 1.2].flatMap((blur) => [0.45, 0.7].map((dark) => ({ size, blur, dark, wide: blur ? 2 : 0 }))));

// The piece of text most likely to be the amount transferred
function amountPiece(pieces) {
  return pieces
    .map((p, i) => ({ p, score: Math.max(-9, ...amountsInLine(p.text, i ? pieces[i - 1].text : "").map((a) => a.score)) + (/NGN|₦/i.test(p.text) ? 1 : 0) }))
    .filter((x) => x.score >= 2 || /NGN\s?\S*\d/.test(x.p.text))
    .sort((a, b) => b.score - a.score || (b.p.bottom - b.p.top) - (a.p.bottom - a.p.top))
    .map((x) => x.p)[0];
}

const bestAmount = (text) => amountsInLine(text).filter((a) => a.score >= 2).sort((a, b) => b.score - a.score)[0];

// Reads the whole photo, then looks at the amount again close up, several times,
// and goes with what most of the looks agree on.
async function studyPage(photo, due, { pieces, looks, plainToo }) {
  const pages = [await pieces(shade(photo), false)];
  if (plainToo) pages.push(await pieces(photo, false));
  const texts = pages.map(rowsFrom);
  const line = pages.map(amountPiece).find(Boolean);
  const votes = texts.map((t) => ({ value: parseReceiptText(t, due), marked: false }));
  if (line) {
    for (const look of looks) {
      votes.push(bestAmount((await pieces(closeUp(photo, line, look), true)).map((p) => p.text).join(" ")));
      // Five looks and every one of them the same: no need to keep looking
      const got = votes.filter((v) => v && v.value);
      if (got.length >= 5 && got.every((v) => v.value === got[0].value) && countVotes(votes).sure) break;
    }
  }
  return { ...countVotes(votes), text: texts.join("\n") };
}

// Most photos are done on the first try. If not, a smaller copy hides grain and
// screen lines, and a turned one straightens a photo taken at an angle.
async function study(blob, due, { source, side, patience, wanted, ...how }) {
  const photo = await openPhoto(blob, side);
  const started = Date.now();
  let best = null, text = "";
  for (const change of [(p) => p, smaller, (p) => turn(p, -5), (p) => turn(p, 5)]) {
    if (best && (Date.now() - started > patience || !wanted())) break;
    const page = await studyPage(change(photo), due, how);
    text += `\n${page.text}`;
    if (!best || (page.amount && (page.sure || !best.amount))) best = { ...page, seen: [...new Set([...(best ? best.seen : []), ...page.seen])] };
    if (best.sure) break;
  }
  return { amount: best.amount, sure: best.sure, seen: best.seen, status: parseReceiptStatus(text), refs: parseReceiptRefs(text), source };
}

async function readNow(blob, due, wanted) {
  if (!wanted()) return NOTHING;
  if (hasMLKit()) {
    try { return await deadline(study(blob, due, { source: "mlkit", pieces: mlkitPieces, side: 2000, looks: [LOOKS[3], LOOKS[5], LOOKS[7], LOOKS[9]], plainToo: true, patience: 6000, wanted }), 20000); }
    catch (e) { console.warn("ML Kit failed, using the backup reader:", e && e.message); }
  }
  try { return await deadline(study(blob, due, { source: "backup", pieces: backupPieces, side: 1600, looks: LOOKS, patience: 10000, wanted }), 45000); }
  catch (e) { console.warn("Backup reader failed:", e && e.message); return NOTHING; }
}

// One photo at a time: the backup reader can't do two at once.
// wanted: says false once the driver removed the receipt, so a retake never
// waits behind a photo nobody needs.
let line = Promise.resolve();
export function readReceipt(blob, { due, wanted = () => true }) {
  const job = line.then(() => readNow(blob, due, wanted));
  line = job.catch(() => {});
  return job;
}

// Which of these photos of one receipt is the clearest? Takes a fraction of a second.
export async function clearestPhoto(files) {
  if (files.length < 2) return 0;
  try {
    const scores = [];
    for (const f of files) scores.push(photoQuality(await openPhoto(f, 1000)));
    return scores.indexOf(Math.max(...scores));
  } catch (e) {
    console.warn("Could not compare the photos:", e && e.message);
    return 0;
  }
}

// Reads the clearest photo. The other one is only read if that didn't give a
// sure answer, so most receipts take the time of one. `both` = both were read.
export async function readReceiptPhotos(files, { due, onPick, wanted }) {
  const best = await clearestPhoto(files);
  if (onPick) onPick(best);
  const first = await readReceipt(files[best], { due, wanted });
  if (first.sure || files.length < 2) return { ...first, best, both: false };
  return addOtherPhoto(files, { ...first, best }, { due, wanted });
}

// Used before stopping a delivery: is the other photo telling the same story?
export async function addOtherPhoto(files, reading, { due, wanted }) {
  const other = 1 - reading.best;
  const second = await readReceipt(files[other], { due, wanted });
  const merged = mergeReadings(reading, second);
  return { ...merged, best: !reading.sure && second.sure ? other : reading.best, both: true };
}
