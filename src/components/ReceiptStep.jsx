import { useEffect, useRef, useState } from "react";
import { T, Btn, MediaCapture } from "./ui";
import { uploadPhoto } from "../supabase";
import { judgeReceipt, naira } from "../receiptCheck";
import { readReceipt, warmUpReader } from "../receiptReader";

const withCommas = (digits) => (digits === "" ? "" : Number(digits).toLocaleString("en-NG"));

// First step at every stop: the driver has to look at the receipt before the
// crate form opens. They type the amount themselves (it is never filled in for
// them), then it's compared with the price and with what the photo says.
export default function ReceiptStep({ stop, onSave, onPass }) {
  const due = Number(stop.price_due || 0);
  const [photos, setPhotos] = useState([]);
  const [typed, setTyped] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState(null);
  const readings = useRef(new Map()); // photo link → promise of what it says

  useEffect(() => { warmUpReader(); }, []);

  const upload = async (file) => {
    const reading = readReceipt(file, { deliveryId: stop.id, due }); // starts while the photo saves
    const url = await uploadPhoto(file);
    readings.current.set(url, reading);
    return url;
  };

  const combinedReading = async () => {
    const all = await Promise.all(photos.map((p) => readings.current.get(p)).filter(Boolean));
    if (all.length === 0) return null;
    if (all.length === 1) return all[0];
    // Customer paid in more than one transfer → add them up, if all could be read
    const match = all.find((r) => r.amount && r.amount === due);
    if (match) return match;
    return { ...all[all.length - 1], amount: all.every((r) => r.amount) ? all.reduce((s, r) => s + r.amount, 0) : null };
  };

  const check = async () => {
    setChecking(true);
    try {
      const reading = await combinedReading();
      const verdict = judgeReceipt({ due, typed, reading });
      const record = { photos, paid: verdict.paid, source: reading ? reading.source : null, ok: verdict.ok, detail: verdict.detail, due, at: new Date().toISOString() };
      if (!verdict.retake) await onSave(record);
      if (verdict.ok) onPass(record);
      else setProblem({ ...verdict, record });
    } finally {
      setChecking(false);
    }
  };

  const goAhead = async () => {
    setChecking(true);
    try {
      const record = { ...problem.record, override: true, at: new Date().toISOString() };
      await onSave(record);
      onPass(record);
    } finally {
      setChecking(false);
    }
  };

  const tryAgain = () => {
    setProblem(null);
    setTyped("");
    if (problem.retake) setPhotos([]);
  };

  if (problem) {
    return (
      <div role="alert" style={{ background: "#FBEAE6", border: `2px solid ${T.red}`, borderRadius: 16, padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke={T.red} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l10 18H2z" /><path d="M12 10v4M12 18h.01" /></svg>
        <div style={{ fontSize: 24, fontWeight: 900, color: T.red, letterSpacing: "-0.02em", lineHeight: 1.2 }}>
          {problem.headline} {problem.action}
        </div>
        {due > 0 && <div style={{ fontSize: 15, fontWeight: 700, color: "#7A2A18" }}>Price for this stop: {naira(due)}</div>}
        <Btn full onClick={tryAgain} disabled={checking}>Check the receipt again</Btn>
        {!problem.retake && (
          <Btn full kind="ghost" onClick={goAhead} disabled={checking}>
            {checking ? "Saving…" : "Boss said go ahead"}
          </Btn>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <div style={{ fontSize: 19, fontWeight: 900, letterSpacing: "-0.02em" }}>Check the receipt first</div>
        <div style={{ fontSize: 14, color: "#5E5E58", marginTop: 4, lineHeight: 1.4 }}>Do this before you offload any eggs.</div>
      </div>

      <MediaCapture
        photos={photos}
        onAddPhoto={(url) => setPhotos((p) => [...p, url])}
        onRemovePhoto={(i) => setPhotos((p) => p.filter((_, idx) => idx !== i))}
        upload={upload}
        maxPhotos={5}
        label="Photo of the receipt"
      />

      <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 15, fontWeight: 800, color: T.ink }}>
        How much does the receipt say?
        <span style={{ position: "relative", display: "block" }}>
          <span aria-hidden="true" style={{ position: "absolute", left: 14, top: 0, height: 58, display: "flex", alignItems: "center", fontSize: 22, fontWeight: 800, color: "#5E5E58" }}>₦</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={withCommas(typed)}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 9))}
            style={{ width: "100%", height: 58, padding: "0 14px 0 38px", fontSize: 24, fontWeight: 900, color: T.ink, border: "1.5px solid #DCDCD6", borderRadius: 14, background: "#fff", fontFamily: "inherit" }}
          />
        </span>
      </label>

      <Btn full kind="green" onClick={check} disabled={checking || photos.length === 0 || typed === ""}>
        {checking ? "Reading the receipt…" : "Check amount"}
      </Btn>
    </div>
  );
}
