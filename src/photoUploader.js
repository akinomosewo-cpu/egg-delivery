// Gets photos to the server on any connection.
//   1. Every photo is shrunk and saved on the device first, so taking one is
//      instant and it can't be lost.
//   2. One photo uploads at a time. There is no fixed time limit: a slow upload
//      keeps going as long as it is still moving, and is only given up on when
//      nothing has moved for a while.
//   3. A photo always uses the same name on the server, so if the reply got lost
//      the next try finds it already there instead of sending it all again.
import { supabase, today } from "./supabase";
import { savePendingPhoto, getPendingPhotoIds, getPendingPhoto, removePendingPhoto, isPendingUrl, looksOffline } from "./offlineQueue";

const BUCKET = "delivery-photos";
const STALLED_MS = 45000;
const MAX_SIDE = 1600; // plenty to read a receipt
const SWAP_KEY = "photoUrlSwap";

// ---- Shrinking ----
export async function shrinkPhoto(file) {
  if (file.type !== "image/jpeg" && file.type !== "image/webp") return file; // signatures are small PNGs already
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.7));
    return blob && blob.size < file.size ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch (e) {
    console.warn("Could not shrink photo, keeping the original:", e && e.message);
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- Links of photos that have finished uploading ----
const readSwap = () => { try { return JSON.parse(localStorage.getItem(SWAP_KEY) || "{}"); } catch { return {}; } };
function rememberLink(id, url) {
  const entries = Object.entries({ ...readSwap(), [id]: url }).slice(-400);
  localStorage.setItem(SWAP_KEY, JSON.stringify(Object.fromEntries(entries)));
}

// Replaces device-only links with real ones wherever the upload has finished
export function withUploadedLinks(v, swap = readSwap()) {
  if (Array.isArray(v)) return v.map((x) => withUploadedLinks(x, swap));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withUploadedLinks(x, swap)]));
  return isPendingUrl(v) && swap[v] ? swap[v] : v;
}

// ---- Sending ----
function send(path, photo, onProgress) {
  return new Promise((resolve, reject) => {
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    const xhr = new XMLHttpRequest();
    let timer;
    const stillMoving = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { xhr.abort(); reject(new Error("network timeout")); }, STALLED_MS);
    };
    xhr.open("POST", `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`);
    xhr.setRequestHeader("apikey", key);
    xhr.setRequestHeader("Authorization", `Bearer ${key}`);
    xhr.setRequestHeader("Content-Type", photo.type || "image/jpeg");
    xhr.setRequestHeader("cache-control", "max-age=3600");
    xhr.upload.onprogress = (e) => { stillMoving(); if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      clearTimeout(timer);
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      const text = xhr.responseText || "";
      if (xhr.status === 409 || /duplicate|already exists/i.test(text)) return resolve(); // got there on an earlier try
      const err = new Error(`Server refused the photo (${xhr.status}) ${text.slice(0, 120)}`);
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => { clearTimeout(timer); reject(new Error("network error")); };
    stillMoving();
    xhr.send(new Blob([photo.buffer], { type: photo.type || "image/jpeg" }));
  });
}

const announce = (detail) => window.dispatchEvent(new CustomEvent("photo-upload", { detail }));

export let uploading = false;
let running = null;

// Uploads everything waiting. `onEach` runs after each photo lands, so a
// delivery is sent the moment its last photo is up. Calling it while it's
// already running just joins that run.
export function uploadWaitingPhotos(onEach) {
  if (!running) running = run(onEach).finally(() => { running = null; });
  return running;
}

async function run(onEach) {
  const tried = new Set();
  let done = 0;
  try {
    for (;;) {
      if (!navigator.onLine) return;
      const ids = await getPendingPhotoIds(); // asked again each time: new photos join in
      const id = ids.find((x) => !tried.has(x));
      if (!id) return;
      tried.add(id);
      const photo = await getPendingPhoto(id);
      if (!photo) continue;
      if (readSwap()[id]) { await removePendingPhoto(id); continue; }
      const total = done + ids.length;
      const report = (part) => announce({ active: true, number: Math.min(done + 1, total), total, percent: Math.round(part * 100) });
      uploading = true;
      report(0);
      try {
        // Photos saved by an older version of the app are still full size
        if (photo.buffer.byteLength > 500000) {
          const small = await shrinkPhoto(new File([photo.buffer], photo.name, { type: photo.type }));
          photo.buffer = await small.arrayBuffer();
          photo.type = small.type;
        }
        const ext = photo.type === "image/png" ? "png" : photo.type.startsWith("video/") ? (photo.name.split(".").pop() || "mp4") : "jpg";
        const [stamp] = id.replace("pending://", "").split("-");
        const day = Number(stamp) ? new Date(Number(stamp)).toLocaleDateString("en-CA") : today();
        const path = `${day}/${id.replace("pending://", "")}.${ext}`;
        await send(path, photo, report);
        rememberLink(id, supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
        await removePendingPhoto(id);
        done += 1;
      } catch (e) {
        console.warn("Photo not uploaded yet, will retry:", e.message);
        if (looksOffline(e)) { window.dispatchEvent(new Event("server-unreachable")); return; }
        continue; // the server refused this one: keep it, let the others through
      } finally {
        uploading = false;
      }
      if (onEach) await onEach();
    }
  } finally {
    uploading = false;
    announce({ active: false });
  }
}

// Used by every camera button in the app. Saves the photo on the device,
// starts sending it, and returns straight away.
export async function uploadPhoto(file) {
  if (file.type.startsWith("video/") && file.size > 20 * 1024 * 1024) {
    throw new Error("That video is too large (over 20MB). Please record a shorter clip and try again.");
  }
  let id;
  try {
    id = await savePendingPhoto(await shrinkPhoto(file));
  } catch (e) {
    console.error("Could not save photo:", e);
    throw new Error("Could not save the photo on this device. Its storage may be full. Free up some space and try again.");
  }
  window.dispatchEvent(new Event("photo-saved"));
  return id;
}
