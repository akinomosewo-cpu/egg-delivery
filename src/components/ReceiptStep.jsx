import { useEffect, useRef, useState } from "react";
import { T, Btn, CameraIcon, forgetPhoto, usePhotoTaker, withSpinner } from "./ui";
import { uploadPhoto } from "../photoUploader";
import { judgeReceipts, judgeWithoutScanner, naira, receiptTotal } from "../receiptCheck";
import { addOtherPhoto, readReceiptPhotos, warmUpReader } from "../receiptReader";

const MAX_RECEIPTS = 10;
const withCommas = (digits) => (digits === "" ? "" : Number(digits).toLocaleString("en-NG"));

// Receipts added but not checked yet stay on the device, so closing the app
// halfway through doesn't lose them.
const DRAFTS = "receiptDrafts";
const readDrafts = () => { try { return JSON.parse(localStorage.getItem(DRAFTS) || "{}"); } catch { return {}; } };
const saveDraft = (id, receipts) => {
  const next = Object.fromEntries(Object.entries({ ...readDrafts(), [id]: receipts }).filter(([, r]) => r && r.length).slice(-10));
  try { localStorage.setItem(DRAFTS, JSON.stringify(next)); } catch { /* storage full */ }
};

// Drafts saved by the previous version had one photo per receipt
const openDraft = (id) => (readDrafts()[id] || []).map((r) => (r.photos ? r : { id: r.url, photos: [r.url], typed: r.typed, reading: r.reading, best: 0 }));

const PHOTOS_EACH = 2;
const PATIENCE = 6000; // longest a driver waits for the scanner after pressing Check
const newestCheck = new Map(); // delivery → time of its latest check

export function ScannerOffBanner({ children }) {
  return (
    <div role="status" style={{ background: T.ink, color: "#fff", borderRadius: 14, padding: "14px 16px", display: "flex", gap: 12, alignItems: "flex-start" }}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={T.yolk} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "none", marginTop: 1 }}><path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M3 3l18 18" /></svg>
      <div>
        <div style={{ fontSize: 16, fontWeight: 900 }}>Admin turned off the receipt scanner</div>
        <div style={{ fontSize: 14, fontWeight: 600, color: "#D9D9D2", marginTop: 3, lineHeight: 1.4 }}>{children}</div>
      </div>
    </div>
  );
}

// First step at every stop: the driver has to look at the receipt before the
// crate form opens. Each receipt gets two photos and its own amount, the app
// reads the clearer photo and does the adding up. Amounts are never filled in
// for the driver.
export default function ReceiptStep({ stop, onSave, onPass, watchScanner }) {
  const due = Number(stop.price_due || 0);
  const scanOff = !!stop.receipt_scan_off;
  const [receipts, setReceipts] = useState(() => openDraft(stop.id)); // [{ id, photos, typed, reading, best }]
  const [previews, setPreviews] = useState({});
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState(null);
  const files = useRef(new Map()); // photo link → file
  const latest = useRef(receipts);
  useEffect(() => { latest.current = receipts; }, [receipts]);
  const jobs = useRef(new Map()); // receipt id → promise of what it says
  const removed = useRef(new Set());
  const adding = useRef(null); // receipt that is getting its second photo
  const offSignal = useRef(null); // lets a check that's running stop waiting

  useEffect(() => { warmUpReader(); }, []);
  useEffect(() => { saveDraft(stop.id, receipts); }, [stop.id, receipts]);
  // While the driver is on this screen, keep asking if an admin has turned the
  // scanner off, so it gets through even if the live connection dropped.
  useEffect(() => (watchScanner ? watchScanner(stop.id) : undefined), [stop.id, watchScanner]);
  useEffect(() => { if (scanOff && offSignal.current) offSignal.current(); }, [scanOff]);

  const change = (id, part) => setReceipts((all) => all.map((r) => (r.id === id ? { ...r, ...part } : r)));

  const read = (id, photos) => {
    const got = photos.map((u) => files.current.get(u));
    if (photos.length < PHOTOS_EACH || got.some((f) => !f)) return;
    const job = readReceiptPhotos(got, { due, onPick: (best) => change(id, { best }), wanted: () => !removed.current.has(id) });
    jobs.current.set(id, job);
    job.then((reading) => change(id, { reading, best: reading.best }));
  };

  const { take, busy, err, camera } = usePhotoTaker(uploadPhoto, (taken) => {
    taken.forEach(({ url, file }) => files.current.set(url, file));
    setPreviews((p) => ({ ...p, ...Object.fromEntries(taken.map(({ url, file }) => [url, URL.createObjectURL(file)])) }));
    const urls = taken.map((t) => t.url);
    const old = receipts.find((r) => r.id === adding.current);
    if (old) {
      const photos = [...old.photos, ...urls].slice(0, PHOTOS_EACH);
      change(old.id, { photos });
      read(old.id, photos);
    } else {
      setReceipts((all) => [...all, { id: urls[0], photos: urls, typed: "", reading: null, best: 0 }]);
      read(urls[0], urls);
    }
  }, "Get the whole receipt in the picture");

  const takeFor = (r) => {
    adding.current = r ? r.id : null;
    take(r ? PHOTOS_EACH - r.photos.length : PHOTOS_EACH);
  };

  const remove = (r) => {
    removed.current.add(r.id);
    r.photos.forEach(forgetPhoto);
    setReceipts((all) => all.filter((x) => x.id !== r.id));
  };

  const total = receiptTotal(receipts);
  const left = due - total;
  const ready = receipts.length > 0 && receipts.every((r) => r.typed !== "" && r.photos.length >= PHOTOS_EACH);

  // The clearest photo of every receipt first, then the spare ones
  const photosInOrder = (list) => {
    const best = (r) => r.photos[r.best || 0] || r.photos[0];
    return [...list.map(best), ...list.flatMap((r) => r.photos.filter((u) => u !== best(r)))];
  };

  // What each receipt says. Before calling an amount wrong, the other photo gets
  // read too, so one bad photo can't stop a delivery.
  const readAll = (list) => Promise.all(list.map(async (r) => {
    let reading = r.reading || (await jobs.current.get(r.id)) || null;
    const got = r.photos.map((u) => files.current.get(u));
    if (reading && reading.sure && !reading.both && reading.amount !== Math.round(Number(r.typed)) && got.every(Boolean) && got.length > 1) {
      reading = await addOtherPhoto(got, reading, { due });
      change(r.id, { reading });
    }
    return { ...r, reading, best: reading ? reading.best : r.best };
  }));

  // Out of time: keep an answer only if it's confirmed or agrees with the driver
  const usable = (r) => {
    const got = latest.current.find((x) => x.id === r.id);
    const reading = (got && got.reading) || r.reading;
    return reading && (reading.both || reading.amount === Math.round(Number(r.typed))) ? reading : null;
  };

  const passWithoutScanner = async () => {
    const verdict = judgeWithoutScanner({ due, receipts });
    const record = { photos: photosInOrder(receipts), paid: verdict.paid, ok: verdict.ok, scanOff: true, detail: verdict.detail, due, at: new Date().toISOString() };
    newestCheck.set(stop.id, record.at);
    await onSave(record);
    finish(record);
  };

  const check = async () => {
    setChecking(true);
    try {
      if (scanOff) return await passWithoutScanner();
      const work = readAll(receipts);
      const answer = await Promise.race([
        work,
        new Promise((r) => setTimeout(() => r("slow"), PATIENCE)),
        new Promise((r) => { offSignal.current = () => r("off"); }),
      ]);
      offSignal.current = null;
      if (answer === "off") return await passWithoutScanner();
      const slow = answer === "slow";
      const list = slow ? receipts.map((r) => ({ ...r, reading: usable(r) })) : answer;
      const verdict = judgeReceipts({ due, receipts: list });
      const record = { photos: photosInOrder(list), paid: verdict.paid, ok: verdict.ok, detail: verdict.detail, due, at: new Date().toISOString() };
      newestCheck.set(stop.id, record.at);
      await onSave(record);
      if (!verdict.ok) return setProblem({ ...verdict, record });
      finish(record);
      if (slow) {
        // The driver has carried on. If the scanner now finds a problem, tell the admins.
        work.then((late) => {
          const v = judgeReceipts({ due, receipts: late });
          if (!v.ok && newestCheck.get(stop.id) === record.at) onSave({ ...record, ok: false, detail: `${v.detail} The scanner found this after the driver carried on.` });
        }).catch(() => {});
      }
    } finally {
      setChecking(false);
    }
  };

  const finish = (record) => {
    saveDraft(stop.id, null);
    onPass(record);
  };

  const goAhead = async () => {
    setChecking(true);
    try {
      const record = { ...problem.record, override: true, at: new Date().toISOString() };
      newestCheck.set(stop.id, record.at);
      await onSave(record);
      finish(record);
    } finally {
      setChecking(false);
    }
  };

  if (problem && !scanOff) {
    return (
      <div role="alert" style={{ background: "#FBEAE6", border: `2px solid ${T.red}`, borderRadius: 16, padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke={T.red} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l10 18H2z" /><path d="M12 10v4M12 18h.01" /></svg>
        <div style={{ fontSize: 24, fontWeight: 900, color: T.red, letterSpacing: "-0.02em", lineHeight: 1.2 }}>
          {problem.headline} {problem.action}
        </div>
        {due > 0 && <div style={{ fontSize: 15, fontWeight: 700, color: "#7A2A18" }}>Price for this stop: {naira(due)}</div>}
        <Btn full onClick={() => setProblem(null)} disabled={checking}>{receipts.length > 1 ? "Check the receipts again" : "Check the receipt again"}</Btn>
        <Btn full kind="ghost" onClick={goAhead} disabled={checking}>
          {checking ? "Saving…" : "Boss said go ahead"}
        </Btn>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {camera}
      {scanOff && <ScannerOffBanner>Take 2 photos of each receipt and type the amount, then carry on.</ScannerOffBanner>}
      <div>
        <div style={{ fontSize: 19, fontWeight: 900, letterSpacing: "-0.02em" }}>{scanOff ? "Take photos of the receipt" : "Check the receipt first"}</div>
        <div style={{ fontSize: 14, color: "#5E5E58", marginTop: 4, lineHeight: 1.4 }}>
          Take 2 photos of each receipt before you offload. If the customer has more than one, add each one.
        </div>
      </div>

      {receipts.map((r, i) => (
        <div key={r.id} style={{ background: "#fff", border: `1.5px solid ${T.line}`, borderRadius: 16, padding: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 36, marginBottom: 8 }}>
            <span style={{ fontSize: 15, fontWeight: 900 }}>{receipts.length > 1 ? `Receipt ${i + 1}` : "Receipt"}</span>
            <button
              onClick={() => remove(r)}
              disabled={checking}
              aria-label={`Remove receipt ${i + 1}`}
              style={{ width: 44, height: 44, margin: "-4px -8px -4px 0", border: "none", background: "none", color: T.mute, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-end" }}>
            <div style={{ display: "flex", gap: 8 }}>
              {Array.from({ length: PHOTOS_EACH }, (_, n) => {
                const url = r.photos[n];
                const clearest = r.photos.length >= PHOTOS_EACH && r.best === n && jobs.current.has(r.id);
                const box = { width: 68, height: 88, borderRadius: 12, boxSizing: "border-box", overflow: "hidden", flex: "none", position: "relative" };
                if (!url) return (
                  <button key={n} onClick={() => takeFor(r)} disabled={busy || checking} aria-label={`Take photo ${n + 1} of receipt ${i + 1}`} style={{ ...box, border: `2px dashed ${T.red}`, background: "#FBEAE6", color: T.red, fontFamily: "inherit", fontSize: 12, fontWeight: 800, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, cursor: "pointer", padding: 4 }}>
                    {CameraIcon}Photo {n + 1}
                  </button>
                );
                return (
                  <div key={n} style={{ ...box, border: `2px solid ${clearest ? T.yolkDark : T.line}`, background: T.greenBg, color: "#2F5E14" }}>
                    {previews[url]
                      ? <img src={previews[url]} alt={`Receipt ${i + 1}, photo ${n + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                      : <span style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, fontSize: 12, fontWeight: 800 }}>{CameraIcon}Saved</span>}
                    {clearest && <span style={{ position: "absolute", left: 0, right: 0, bottom: 0, background: T.yolkDark, color: "#fff", fontSize: 11, fontWeight: 800, textAlign: "center", padding: "2px 0" }}>Clearest</span>}
                  </div>
                );
              })}
            </div>
            <label style={{ flex: "1 1 170px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6, fontSize: 14, fontWeight: 800, color: T.ink }}>
              {receipts.length > 1 ? `Amount on receipt ${i + 1}` : "How much does it say?"}
              <span style={{ position: "relative", display: "block" }}>
                <span aria-hidden="true" style={{ position: "absolute", left: 14, top: 0, height: 56, display: "flex", alignItems: "center", fontSize: 20, fontWeight: 800, color: "#5E5E58" }}>₦</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={checking}
                  value={withCommas(r.typed)}
                  onChange={(e) => change(r.id, { typed: e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 9) })}
                  style={{ width: "100%", height: 56, padding: "0 12px 0 36px", fontSize: 22, fontWeight: 900, color: T.ink, border: "1.5px solid #DCDCD6", borderRadius: 14, background: "#fff", fontFamily: "inherit" }}
                />
              </span>
            </label>
          </div>
        </div>
      ))}

      {receipts.length < MAX_RECEIPTS && (
        <button
          onClick={() => takeFor(null)}
          disabled={busy || checking}
          className="btn-soft"
          style={{ minHeight: 56, borderRadius: 14, border: receipts.length ? "1.5px dashed #B9B9B2" : "none", background: receipts.length ? "#fff" : T.yolk, color: T.ink, fontSize: 16, fontWeight: 900, fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, cursor: "pointer", opacity: busy ? 0.5 : 1 }}
        >
          {busy ? withSpinner("Saving photos…") : <>{CameraIcon} {receipts.length ? "Add another receipt" : "Take 2 photos of the receipt"}</>}
        </button>
      )}
      {err && <div style={{ fontSize: 13, color: T.red, fontWeight: 700 }}>{err}</div>}

      {receipts.length > 1 && due > 0 && (
        <div aria-live="polite" style={{ background: left === 0 ? T.greenBg : T.tan, borderRadius: 14, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: "#5E5E58" }}>Total so far<br /><span style={{ fontSize: 20, fontWeight: 900, color: T.ink }}>{naira(total)}</span></span>
          <span style={{ fontSize: 15, fontWeight: 800, color: left === 0 ? "#2F5E14" : left < 0 ? T.red : T.ink, textAlign: "right" }}>
            {left === 0 ? "Matches the price" : left > 0 ? `${naira(left)} left to pay` : `${naira(-left)} too much`}
          </span>
        </div>
      )}

      <Btn full kind="green" onClick={check} disabled={checking || busy || !ready}>
        {scanOff ? (checking ? "Saving…" : "Save and carry on") : checking ? (receipts.length > 1 ? "Checking the receipts…" : "Reading the receipt…") : receipts.length > 1 ? "Check total" : "Check amount"}
      </Btn>
    </div>
  );
}
