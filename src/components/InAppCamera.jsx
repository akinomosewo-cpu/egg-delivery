import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// A camera inside the app itself. The usual way opens the tablet's separate
// camera app, which a locked kiosk tablet blocks unless it's on the allowed list.
export function canUseInAppCamera() {
  const cap = window.Capacitor;
  const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const android = native ? cap.getPlatform() === "android" : /android/i.test(navigator.userAgent);
  return android && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

const bar = { display: "flex", alignItems: "center", justifyContent: "center", gap: 14, padding: "18px 20px calc(18px + env(safe-area-inset-bottom))", background: "#111111" };
const side = { minHeight: 52, padding: "0 22px", borderRadius: 14, border: "1.5px solid #55554F", background: "transparent", color: "#fff", fontFamily: "inherit", fontSize: 16, fontWeight: 800, cursor: "pointer" };

// count: how many photos to take in one go. onPhotos gets them all together.
export default function InAppCamera({ count = 1, hint, onPhotos, onCancel, onFail }) {
  const video = useRef(null);
  const [ready, setReady] = useState(false);
  const [shots, setShots] = useState([]); // [{ blob, url }]
  const [resting, setResting] = useState(false); // so a double tap can't take the same photo twice
  const allShots = useRef([]);
  const failed = useRef(onFail);
  useEffect(() => { failed.current = onFail; });

  useEffect(() => {
    let stream = null;
    let closed = false;
    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
      .then(async (s) => {
        stream = s;
        if (closed) return s.getTracks().forEach((t) => t.stop());
        video.current.srcObject = s;
        await video.current.play();
        if (!closed) setReady(true);
      })
      .catch((e) => { if (!closed) failed.current(e); });
    return () => {
      closed = true;
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => () => allShots.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const take = () => {
    const v = video.current;
    setResting(true);
    setTimeout(() => setResting(false), 600);
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    c.toBlob((blob) => {
      if (!blob) return;
      const s = { blob, url: URL.createObjectURL(blob) };
      allShots.current.push(s);
      setShots((all) => (all.length < count ? [...all, s] : all));
    }, "image/jpeg", 0.88);
  };

  const done = shots.length >= count;
  const files = () => shots.map((s, i) => new File([s.blob], `photo_${Date.now()}_${i + 1}.jpg`, { type: "image/jpeg" }));
  const fill = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" };
  return createPortal(
    <div role="dialog" aria-label="Camera" style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#000", display: "flex", flexDirection: "column", fontFamily: "'Helvetica Neue', 'Segoe UI', Arial, system-ui, sans-serif" }}>
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
        <video ref={video} playsInline muted style={fill} />
        {done && (
          <div style={{ position: "absolute", inset: 0, background: "#000", display: "flex", gap: 6 }}>
            {shots.map((s, i) => <img key={s.url} src={s.url} alt={count > 1 ? `Photo ${i + 1}` : "Photo just taken"} style={{ flex: 1, minWidth: 0, height: "100%", objectFit: "contain" }} />)}
          </div>
        )}
        {count > 1 && !done && (
          <div aria-live="polite" style={{ position: "absolute", left: 16, right: 16, top: "calc(16px + env(safe-area-inset-top))", display: "flex", justifyContent: "center" }}>
            <div style={{ background: "rgba(17,17,17,0.88)", color: "#fff", borderRadius: 14, padding: "10px 16px", textAlign: "center" }}>
              <div style={{ fontSize: 18, fontWeight: 900 }}>Photo {shots.length + 1} of {count}</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: "#D9D9D2", marginTop: 2 }}>{shots.length ? "Now take the same one again" : hint}</div>
            </div>
          </div>
        )}
      </div>
      {done ? (
        <div style={bar}>
          <button style={side} onClick={() => setShots([])}>Retake</button>
          <button style={{ ...side, background: "#A6E838", borderColor: "#A6E838", color: "#111111" }} onClick={() => onPhotos(files())}>{count > 1 ? "Use photos" : "Use photo"}</button>
        </div>
      ) : (
        <div style={{ ...bar, justifyContent: "space-between" }}>
          <button style={side} onClick={onCancel}>Cancel</button>
          <button aria-label="Take photo" disabled={!ready || resting} onClick={take} style={{ width: 76, height: 76, borderRadius: "50%", border: "5px solid #fff", background: "#A6E838", opacity: ready && !resting ? 1 : 0.4, cursor: "pointer" }} />
          <span style={{ width: 96, display: "flex", justifyContent: "flex-end" }}>
            {shots.map((s) => <img key={s.url} src={s.url} alt="" style={{ width: 52, height: 64, objectFit: "cover", borderRadius: 10, border: "2px solid #A6E838" }} />)}
          </span>
        </div>
      )}
    </div>,
    document.body
  );
}
