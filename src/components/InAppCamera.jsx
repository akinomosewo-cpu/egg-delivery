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

export default function InAppCamera({ onPhoto, onCancel, onFail }) {
  const video = useRef(null);
  const [ready, setReady] = useState(false);
  const [shot, setShot] = useState(null); // { blob, url }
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

  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  const take = () => {
    const v = video.current;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    c.toBlob((blob) => { if (blob) setShot({ blob, url: URL.createObjectURL(blob) }); }, "image/jpeg", 0.88);
  };

  const fill = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" };
  return createPortal(
    <div role="dialog" aria-label="Camera" style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#000", display: "flex", flexDirection: "column", fontFamily: "Inter, system-ui, sans-serif" }}>
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
        <video ref={video} playsInline muted style={fill} />
        {shot && <img src={shot.url} alt="Photo just taken" style={{ ...fill, background: "#000" }} />}
      </div>
      {shot ? (
        <div style={bar}>
          <button style={side} onClick={() => setShot(null)}>Retake</button>
          <button style={{ ...side, background: "#A6E838", borderColor: "#A6E838", color: "#111111" }} onClick={() => onPhoto(new File([shot.blob], `photo_${Date.now()}.jpg`, { type: "image/jpeg" }))}>Use photo</button>
        </div>
      ) : (
        <div style={{ ...bar, justifyContent: "space-between" }}>
          <button style={side} onClick={onCancel}>Cancel</button>
          <button aria-label="Take photo" disabled={!ready} onClick={take} style={{ width: 76, height: 76, borderRadius: "50%", border: "5px solid #fff", background: "#A6E838", opacity: ready ? 1 : 0.4, cursor: "pointer" }} />
          <span aria-hidden="true" style={{ width: 96 }} />
        </div>
      )}
    </div>,
    document.body
  );
}
