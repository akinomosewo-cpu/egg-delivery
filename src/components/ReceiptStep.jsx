import { useEffect, useRef, useState } from "react";
import { T, Btn, CameraIcon, forgetPhoto, usePhotoTaker, withSpinner } from "./ui";
import { uploadPhoto } from "../photoUploader";
import { judgeReceipts, naira, receiptTotal } from "../receiptCheck";
import { readReceipt, warmUpReader } from "../receiptReader";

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

// First step at every stop: the driver has to look at the receipt before the
// crate form opens. Each receipt gets its own photo and its own amount, and the
// app does the adding up. Amounts are never filled in for the driver.
export default function ReceiptStep({ stop, onSave, onPass }) {
  const due = Number(stop.price_due || 0);
  const [receipts, setReceipts] = useState(() => readDrafts()[stop.id] || []); // [{ url, typed, reading }]
  const [previews, setPreviews] = useState({});
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState(null);
  const reading = useRef(new Map()); // photo link → promise of what it says

  useEffect(() => { warmUpReader(); }, []);
  useEffect(() => { saveDraft(stop.id, receipts); }, [stop.id, receipts]);

  const change = (url, part) => setReceipts((all) => all.map((r) => (r.url === url ? { ...r, ...part } : r)));

  const { take, busy, err, camera } = usePhotoTaker(uploadPhoto, (url, file) => {
    setPreviews((p) => ({ ...p, [url]: URL.createObjectURL(file) }));
    setReceipts((all) => [...all, { url, typed: "", reading: null }]);
    const job = readReceipt(file, { due });
    reading.current.set(url, job);
    job.then((r) => change(url, { reading: r }));
  });

  const remove = (url) => {
    forgetPhoto(url);
    setReceipts((all) => all.filter((r) => r.url !== url));
  };

  const total = receiptTotal(receipts);
  const left = due - total;
  const ready = receipts.length > 0 && receipts.every((r) => r.typed !== "");

  const check = async () => {
    setChecking(true);
    try {
      // A slow tablet mustn't leave the driver stuck: after 20 seconds go by what was typed
      const tooLong = new Promise((r) => setTimeout(() => r(null), 20000));
      const done = await Promise.all(receipts.map(async (r) => ({ ...r, reading: r.reading || (await Promise.race([reading.current.get(r.url), tooLong])) || null })));
      const verdict = judgeReceipts({ due, receipts: done });
      const record = { photos: receipts.map((r) => r.url), paid: verdict.paid, ok: verdict.ok, detail: verdict.detail, due, at: new Date().toISOString() };
      await onSave(record);
      if (verdict.ok) finish(record);
      else setProblem({ ...verdict, record });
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
      await onSave(record);
      finish(record);
    } finally {
      setChecking(false);
    }
  };

  if (problem) {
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
      <div>
        <div style={{ fontSize: 19, fontWeight: 900, letterSpacing: "-0.02em" }}>Check the receipt first</div>
        <div style={{ fontSize: 14, color: "#5E5E58", marginTop: 4, lineHeight: 1.4 }}>
          Do this before you offload any eggs. If the customer has more than one receipt, add each one.
        </div>
      </div>

      {receipts.map((r, i) => (
        <div key={r.url} style={{ display: "flex", gap: 12, alignItems: "flex-end" }}>
          {previews[r.url] ? (
            <img src={previews[r.url]} alt={`Receipt ${i + 1}`} style={{ width: 64, height: 84, objectFit: "cover", borderRadius: 12, border: `1.5px solid ${T.line}`, flex: "none" }} />
          ) : (
            <div style={{ width: 64, height: 84, borderRadius: 12, border: `1.5px solid ${T.yolk}`, background: T.greenBg, color: T.yolkDark, fontSize: 11, fontWeight: 800, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, flex: "none" }}>
              {CameraIcon}
              <span>Saved</span>
            </div>
          )}
          <label style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6, fontSize: 14, fontWeight: 800, color: T.ink }}>
            {receipts.length > 1 ? `Amount on receipt ${i + 1}` : "How much does the receipt say?"}
            <span style={{ position: "relative", display: "block" }}>
              <span aria-hidden="true" style={{ position: "absolute", left: 14, top: 0, height: 56, display: "flex", alignItems: "center", fontSize: 20, fontWeight: 800, color: "#5E5E58" }}>₦</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={withCommas(r.typed)}
                onChange={(e) => change(r.url, { typed: e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 9) })}
                style={{ width: "100%", height: 56, padding: "0 12px 0 36px", fontSize: 22, fontWeight: 900, color: T.ink, border: "1.5px solid #DCDCD6", borderRadius: 14, background: "#fff", fontFamily: "inherit" }}
              />
            </span>
          </label>
          <button
            onClick={() => remove(r.url)}
            aria-label={`Remove receipt ${i + 1}`}
            style={{ width: 44, height: 56, border: "none", background: "none", color: T.mute, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flex: "none" }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      ))}

      {receipts.length < MAX_RECEIPTS && (
        <button
          onClick={take}
          disabled={busy || checking}
          className="btn-soft"
          style={{ minHeight: 52, borderRadius: 14, border: receipts.length ? "1.5px dashed #B9B9B2" : "none", background: receipts.length ? "#fff" : T.tan, color: T.ink, fontSize: 15, fontWeight: 800, fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, cursor: "pointer", opacity: busy ? 0.5 : 1 }}
        >
          {busy ? withSpinner("Saving photo…") : <>{CameraIcon} {receipts.length ? "Add another receipt" : "Take a photo of the receipt"}</>}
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
        {checking ? (receipts.length > 1 ? "Checking the receipts…" : "Reading the receipt…") : receipts.length > 1 ? "Check total" : "Check amount"}
      </Btn>
    </div>
  );
}
