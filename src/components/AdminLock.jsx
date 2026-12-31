import { useCallback, useEffect, useRef, useState } from "react";
import { T, Btn } from "./ui";
import { askFaceId, faceIdChoice, faceIdName, setFaceIdChoice } from "../faceId";

const FaceIcon = (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 9.5v1M15 9.5v1M12 9.5v3h-.8M9 15.5c1.8 1.3 4.2 1.3 6 0" />
  </svg>
);

// The admin PIN screen. On an iPhone with Face ID turned on, it asks for the
// face straight away and the PIN pad stays there as the backup.
export default function AdminLock({ pin, onUnlock }) {
  const [entry, setEntry] = useState("");
  const [wrong, setWrong] = useState(false);
  const [name, setName] = useState(null); // "Face ID" when this phone can use it
  const [offer, setOffer] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reoffer, setReoffer] = useState(false);
  const unlock = useRef(onUnlock);
  useEffect(() => { unlock.current = onUnlock; });

  const openWithFace = useCallback(async () => {
    setAsking(true);
    const yes = await askFaceId();
    setAsking(false);
    if (yes) unlock.current();
  }, []);

  useEffect(() => {
    let gone = false;
    faceIdName().then((n) => {
      if (gone || !n) return;
      setName(n);
      if (faceIdChoice() === "on") openWithFace();
    });
    return () => { gone = true; };
  }, [openWithFace]);

  const press = (k) => {
    setWrong(false);
    if (k === "⌫") return setEntry((p) => p.slice(0, -1));
    const next = (entry + k).slice(0, 4);
    if (next.length < 4) return setEntry(next);
    setEntry("");
    if (next !== pin) return setWrong(true);
    if (name && !faceIdChoice()) setOffer(true);
    else onUnlock();
  };

  // Said "Not now" before and changed their mind
  const canTurnOn = name && faceIdChoice() === "no";

  if (offer) {
    return (
      <div style={{ background: T.card, border: `1.5px solid ${T.line}`, borderRadius: 16, padding: 20, marginTop: 30, display: "flex", flexDirection: "column", gap: 12, textAlign: "center" }}>
        <span style={{ alignSelf: "center" }}>{FaceIcon}</span>
        <div style={{ fontWeight: 900, fontSize: 20 }}>Use {name} next time?</div>
        <div style={{ fontSize: 14, color: "#5E5E58", lineHeight: 1.4 }}>Admin opens as soon as you look at the phone. Your PIN still works. Anyone whose face is saved on this phone will be able to open Admin.</div>
        <Btn full kind="green" disabled={asking} onClick={async () => {
          setAsking(true);
          const yes = await askFaceId();
          setAsking(false);
          if (yes) setFaceIdChoice("on");
          onUnlock();
        }}>Turn on {name}</Btn>
        <Btn full kind="ghost" disabled={asking} onClick={() => { setFaceIdChoice("no"); onUnlock(); }}>Not now</Btn>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, paddingTop: 30 }}>
      <div style={{ fontWeight: 900, fontSize: 22 }}>Admin</div>
      <div style={{ color: "#5E5E58", fontSize: 13, fontWeight: 600 }}>Enter PIN to continue</div>
      <div style={{ display: "flex", gap: 10 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ width: 16, height: 16, borderRadius: 99, border: `2px solid ${wrong ? T.red : T.yolkDark}`, background: entry.length > i ? T.yolkDark : "transparent" }} />
        ))}
      </div>
      {wrong && <div role="alert" style={{ color: T.red, fontSize: 13, fontWeight: 700 }}>Wrong PIN. Try again.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 70px)", gap: 10, marginTop: 6 }}>
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((k, i) => (k === "" ? <div key={i} /> : (
          <button key={i} onClick={() => press(k)} aria-label={k === "⌫" ? "Delete" : k} style={{ height: 62, borderRadius: 16, border: `1.5px solid ${T.line}`, background: T.card, fontSize: 22, fontWeight: 800, color: T.ink, cursor: "pointer", fontFamily: "inherit" }}>{k}</button>
        )))}
      </div>
      {name && faceIdChoice() === "on" && (
        <button
          disabled={asking}
          onClick={openWithFace}
          className="btn-soft"
          style={{ minHeight: 52, padding: "0 20px", borderRadius: 14, border: "none", background: T.ink, color: "#fff", fontFamily: "inherit", fontSize: 15, fontWeight: 800, display: "flex", alignItems: "center", gap: 10, cursor: "pointer", marginTop: 4 }}
        >
          {FaceIcon} Open with {name}
        </button>
      )}
      {canTurnOn && (
        <button onClick={() => { setFaceIdChoice(""); setWrong(false); setEntry(""); setReoffer(true); }} style={{ minHeight: 44, border: "none", background: "none", color: T.ink, fontFamily: "inherit", fontSize: 14, fontWeight: 800, textDecoration: "underline", cursor: "pointer" }}>Use {name} instead</button>
      )}
      {reoffer && <div role="status" style={{ fontSize: 13, fontWeight: 700, color: "#5E5E58" }}>Enter your PIN once to turn on {name}.</div>}
    </div>
  );
}
