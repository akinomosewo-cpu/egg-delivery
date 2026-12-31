import { useRef, useState, useEffect, forwardRef, useImperativeHandle } from "react";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import InAppCamera, { canUseInAppCamera } from "./InAppCamera";
import { isPendingUrl, removePendingPhoto } from "../offlineQueue";

export const T = {
  ink: "#111111",
  paper: "#FAFAF8",
  card: "#FFFFFF",
  line: "#E6E6E2",
  yolk: "#A6E838",
  yolkDark: "#4E8A00",
  green: "#3E7A1E",
  greenBg: "#E4F7C0",
  red: "#C93F27",
  mute: "#75756E",
  tan: "#F0F0EC",
};

export const fmtQty = (crates, eggs) => {
  const parts = [];
  if (crates > 0) parts.push(`${crates} crate${crates !== 1 ? "s" : ""}`);
  if (eggs > 0) parts.push(`${eggs} egg${eggs !== 1 ? "s" : ""}`);
  return parts.length ? parts.join(" + ") : "0";
};

export const fmtTime = (ts) =>
  ts ? new Date(ts).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" }) : "";

export const fmtDateTime = (ts) =>
  ts
    ? new Date(ts).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";

// Shows a small spinner in front of in-progress labels ("Saving…", "Claiming…")
export const withSpinner = (children) =>
  typeof children === "string" && children.endsWith("…") ? (
    <>
      <span className="btn-spin" aria-hidden="true" />
      {children}
    </>
  ) : (
    children
  );

const BTN_KINDS = {
  primary: { background: T.yolk, color: T.ink, ledge: "#7FBF1F", raised: true },
  green: { background: T.green, color: "#fff", ledge: "#24500E", raised: true },
  ghost: { background: "transparent", color: T.mute, ledge: null, raised: false },
  danger: { background: "#FBE7E2", color: T.red, ledge: null, raised: false },
  soft: { background: T.tan, color: T.ink, ledge: null, raised: false },
};

export const Btn = ({ children, onClick, kind = "primary", full, small, disabled }) => {
  const k = BTN_KINDS[kind] || BTN_KINDS.soft;
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={k.raised ? "btn-raised" : kind === "ghost" ? undefined : "btn-soft"}
      style={{
        fontFamily: "inherit",
        cursor: disabled ? "not-allowed" : "pointer",
        border: kind === "ghost" ? `1.5px solid ${T.line}` : "none",
        borderRadius: small ? 12 : 14,
        fontWeight: 800,
        fontSize: small ? 13 : 16,
        minHeight: small ? 40 : 52,
        padding: small ? "8px 16px" : "14px 20px",
        width: full ? "100%" : "auto",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        opacity: disabled ? 0.45 : 1,
        background: kind === "ghost" ? "#fff" : k.background,
        color: k.color,
        "--ledge": k.ledge || "transparent",
        letterSpacing: "-0.01em",
      }}
    >
      {withSpinner(children)}
    </button>
  );
};

export const Tag = ({ children, color, bg }) => (
  <span
    style={{
      fontSize: 12,
      fontWeight: 800,
      letterSpacing: 0,
      color,
      background: bg,
      padding: "5px 10px",
      borderRadius: 999,
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </span>
);

export const NumInput = ({ label, value, onChange, width = 90, decimal = false, fractions = false }) => (
  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: "#5E5E58", fontWeight: 700 }}>
    {label}
    <input
      type="text"
      inputMode={decimal ? "decimal" : "numeric"}
      pattern={decimal ? "[0-9]*[.]?[0-9]*" : "[0-9]*"}
      value={value}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === "") return onChange("");
        const re = decimal ? /^\d*\.?\d*$/ : /^\d*$/;
        if (re.test(raw)) onChange(raw);
      }}
      style={{
        width,
        height: 50,
        padding: "0 12px",
        fontSize: 18,
        fontWeight: 800,
        color: T.ink,
        border: "1.5px solid #DCDCD6",
        borderRadius: 12,
        background: "#fff",
        fontFamily: "inherit",
      }}
    />
    {fractions && (
      <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
        {[["½", 0.5], ["¼", 0.25], ["¾", 0.75]].map(([label2, frac]) => (
          <button
            key={label2}
            type="button"
            onClick={() => {
              const whole = Math.floor(Number(value) || 0);
              onChange(String(whole + frac));
            }}
            style={{
              flex: 1, minHeight: 36, fontSize: 14, fontWeight: 800,
              color: T.ink, background: T.tan, border: `1px solid ${T.line}`,
              borderRadius: 10, cursor: "pointer", fontFamily: "inherit",
            }}
          >
            {label2}
          </button>
        ))}
      </div>
    )}
  </label>
);

export const TextInput = ({ label, value, onChange, placeholder }) => (
  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: "#5E5E58", fontWeight: 700, flex: 1 }}>
    {label}
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={{
        width: "100%", boxSizing: "border-box", height: 50, padding: "0 14px",
        fontSize: 16, color: T.ink, border: "1.5px solid #DCDCD6",
        borderRadius: 12, background: "#fff", fontFamily: "inherit",
      }}
    />
  </label>
);

// Opens the phone's own camera app. Used on iPhone, and as a fallback when the
// camera inside the app (InAppCamera) can't start.
// capture="environment" on a file input is ignored inside Capacitor's WebView,
// so this is the only reliable way to go straight to the camera.
const takePhotoWithCapacitor = async () => {
  try {
    const photo = await Camera.getPhoto({
      resultType: CameraResultType.DataUrl,
      source: CameraSource.Camera,
      quality: 80,
      correctOrientation: true,
    });
    const res = await fetch(photo.dataUrl);
    const blob = await res.blob();
    return new File([blob], `photo_${Date.now()}.jpg`, { type: "image/jpeg" });
  } catch (e) {
    // User cancelled — return null silently
    if (!e || !e.message || e.message.toLowerCase().includes("cancel") || e.message.toLowerCase().includes("no image")) return null;
    throw e;
  }
};

export const CameraIcon = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);

const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

// Opens the camera, saves what was taken, and hands back [{ url, file }].
// take(2) asks for two photos in a row. Fewer can come back (cancelled halfway,
// or on the iPhone website, which only allows one at a time).
export function usePhotoTaker(upload, onPhotos, hint) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [cameraOpen, setCameraOpen] = useState(0); // how many photos it was opened for
  const wanted = useRef(1);

  const save = async (getFiles) => {
    setBusy(true);
    try {
      const files = await getFiles();
      if (!files.length) return; // cancelled
      const taken = [];
      for (const file of files) taken.push({ url: await upload(file), file });
      onPhotos(taken);
    } catch (ex) {
      setErr(ex.message || "Camera failed. Check permissions and try again.");
      console.error(ex);
    } finally {
      setBusy(false);
    }
  };

  const withDeviceCamera = () => save(async () => {
    const files = [];
    while (files.length < (isNative() ? wanted.current : 1)) {
      const file = await takePhotoWithCapacitor();
      if (!file) break;
      files.push(file);
    }
    return files;
  });

  const take = (count = 1) => {
    if (busy) return;
    wanted.current = count;
    setErr(null);
    if (canUseInAppCamera()) setCameraOpen(count);
    else withDeviceCamera();
  };

  const cameraFailed = (e) => {
    setCameraOpen(0);
    if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) {
      setErr("Camera is turned off for this app. Turn it on in the tablet's settings: Apps, this app, Permissions, Camera.");
    } else withDeviceCamera();
  };

  const camera = cameraOpen ? (
    <InAppCamera
      count={cameraOpen}
      hint={hint}
      onPhotos={(files) => { setCameraOpen(0); save(async () => files); }}
      onCancel={() => setCameraOpen(0)}
      onFail={cameraFailed}
    />
  ) : null;

  return { take, busy, err, camera };
}

// A photo the driver removed doesn't need to be uploaded any more
export const forgetPhoto = (url) => { if (isPendingUrl(url)) removePendingPhoto(url).catch(() => {}); };

// MediaCapture — shared across the whole app (stop photos, receipt,
// debt collection, warehouse counts). Camera icon greys out while saving.
export const MediaCapture = ({ photos, onAddPhoto, onRemovePhoto, upload, maxPhotos = 5, label = "Photos" }) => {
  const [previews, setPreviews] = useState({}); // photos waiting on this device have no web link yet
  const atMax = photos.length >= maxPhotos;
  const { take, busy: busyPhoto, err, camera } = usePhotoTaker(upload, ([{ url, file }]) => {
    if (isPendingUrl(url)) setPreviews((p) => ({ ...p, [url]: URL.createObjectURL(file) }));
    onAddPhoto(url);
  });

  return (
    <div>
      <div style={{ fontSize: 13, color: "#5E5E58", fontWeight: 700, marginBottom: 8 }}>
        {label} <span style={{ color: T.mute, fontWeight: 600 }}>({photos.length}/{maxPhotos})</span>
      </div>

      {/* Thumbnail strip + camera icon placeholder */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        {photos.map((p, i) => (
          <div key={i} style={{ position: "relative" }}>
            {p.startsWith("pending://") && !previews[p] ? (
              <div style={{
                width: 64, height: 64, borderRadius: 12, border: `1.5px solid ${T.yolk}`,
                background: T.greenBg, display: "flex", flexDirection: "column", gap: 4,
                alignItems: "center", justifyContent: "center", fontSize: 10, color: T.yolkDark, fontWeight: 800,
              }}>
                {CameraIcon}
                <div>Saved</div>
              </div>
            ) : (
              <img
                src={previews[p] || p}
                alt={`photo ${i + 1}`}
                style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 12, border: `1.5px solid ${T.line}`, display: "block" }}
              />
            )}
            <button
              onClick={() => { forgetPhoto(p); onRemovePhoto(i); }}
              aria-label={`Remove photo ${i + 1}`}
              style={{
                position: "absolute", top: -8, right: -8, width: 26, height: 26,
                borderRadius: 99, border: "2px solid #fff", background: T.ink, color: "#fff",
                cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center",
                boxShadow: "0 2px 6px rgba(0,0,0,0.2)",
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        ))}

        {/* Camera icon — visibly greyed out while uploading */}
        {!atMax && (
          <div
            style={{
              width: 64, height: 64, borderRadius: 12, border: "1.5px dashed #B9B9B2",
              background: "#fff", color: T.mute,
              display: "flex", alignItems: "center", justifyContent: "center",
              opacity: busyPhoto ? 0.35 : 1,
              pointerEvents: "none",
              transition: "opacity 0.2s",
            }}
          >
            {busyPhoto ? <span className="btn-spin" aria-hidden="true" style={{ margin: 0 }} /> : CameraIcon}
          </div>
        )}
      </div>

      {camera}

      {/* Take photo */}
      <button
        onClick={() => take()}
        disabled={busyPhoto || atMax}
        className="btn-soft"
        style={{
          minHeight: 46, padding: "0 16px", borderRadius: 12, border: "none",
          background: T.tan, color: T.ink, fontSize: 14, fontWeight: 800,
          fontFamily: "inherit", display: "inline-flex", alignItems: "center", gap: 8,
          opacity: (busyPhoto || atMax) ? 0.45 : 1,
          cursor: (busyPhoto || atMax) ? "not-allowed" : "pointer",
        }}
      >
        {busyPhoto ? withSpinner("Saving photo…") : <>{CameraIcon} Take a photo now</>}
      </button>

      {err && <div style={{ fontSize: 12, color: T.red, fontWeight: 700, marginTop: 6 }}>{err}</div>}
    </div>
  );
};

// Finger/mouse signature pad
export const SignaturePad = ({ onCapture, upload }) => {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const hasDrawn = useRef(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const getPos = (e, canvas) => {
    const rect = canvas.getBoundingClientRect();
    const t = e.touches && e.touches[0];
    const clientX = t ? t.clientX : e.clientX;
    const clientY = t ? t.clientY : e.clientY;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const start = (e) => {
    e.preventDefault();
    drawing.current = true;
    const c = canvasRef.current;
    const ctx = c.getContext("2d");
    const p = getPos(e, c);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e) => {
    if (!drawing.current) return;
    e.preventDefault();
    const c = canvasRef.current;
    const ctx = c.getContext("2d");
    const p = getPos(e, c);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#111111";
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    hasDrawn.current = true;
  };
  const end = () => { drawing.current = false; };
  const clear = () => {
    const c = canvasRef.current;
    c.getContext("2d").clearRect(0, 0, c.width, c.height);
    hasDrawn.current = false;
  };
  const confirm = () => {
    if (!hasDrawn.current) return;
    canvasRef.current.toBlob(async (blob) => {
      if (!blob) return;
      setBusy(true);
      setErr(null);
      try {
        const file = new File([blob], "signature.png", { type: "image/png" });
        const url = await upload(file);
        onCapture(url);
      } catch (ex) {
        setErr(ex.message || "Could not save signature — try again");
        console.error(ex);
      } finally {
        setBusy(false);
      }
    }, "image/png");
  };

  return (
    <div>
      <canvas
        ref={canvasRef} width={300} height={120}
        style={{ width: "100%", height: 130, border: "1.5px solid #DCDCD6", borderRadius: 12, background: "#fff", touchAction: "none", display: "block" }}
        onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end}
        onTouchStart={start} onTouchMove={move} onTouchEnd={end}
      />
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <Btn kind="ghost" small onClick={clear}>Clear</Btn>
        <Btn small onClick={confirm} disabled={busy}>{busy ? "Saving…" : "Use this signature"}</Btn>
      </div>
      {err && <div style={{ fontSize: 12, color: T.red, fontWeight: 700, marginTop: 6 }}>{err}</div>}
    </div>
  );
};
