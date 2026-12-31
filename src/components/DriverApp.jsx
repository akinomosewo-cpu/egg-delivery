import { useState, useEffect, useRef, useCallback } from "react";
import { T, Btn, Tag, NumInput, MediaCapture, SignaturePad, fmtQty } from "./ui";
import { uploadPhoto } from "../photoUploader";
import { tagAsDriver } from "../notifications";
import { queueAction, looksOffline, hasPendingPhoto } from "../offlineQueue";
import { naira } from "../receiptCheck";
import ReceiptStep, { ScannerOffBanner } from "./ReceiptStep";


const sizesLine = (d) => {
  const parts = [
    ["Big large", d.big_large_assigned],
    ["Small large", d.small_large_assigned],
    ["Medium", d.medium_assigned],
    ["Pullet", d.pullet_assigned],
    ["Extra", d.extra_assigned],
  ].filter(([, v]) => v > 0);
  return parts.length ? parts.map(([l, v]) => `${l}: ${v}`).join(" · ") : null;
};

// Egg-shaped status marker used in the route list (replaces the old emoji icons)
const EGG_STYLE = {
  delivered: { background: T.yolk, border: `2px solid ${T.yolkDark}` },
  arrived: { background: "#fff", border: `2px solid ${T.ink}` },
  in_transit: { background: T.greenBg, border: `2px solid ${T.yolkDark}` },
  pending: { background: "transparent", border: "2px solid #C9C9C2" },
};
const StatusEgg = ({ status, size = 18 }) => (
  <span
    aria-hidden="true"
    style={{
      display: "inline-block",
      flex: "none",
      width: size,
      height: Math.round(size * 1.3),
      boxSizing: "border-box",
      borderRadius: "50% 50% 50% 50% / 60% 60% 40% 40%",
      ...(EGG_STYLE[status] || EGG_STYLE.pending),
    }}
  />
);
const ArrowIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

const STATUS_LABEL = {
  pending: "Not started",
  in_transit: "On the way",
  arrived: "Arrived",
  delivered: "Delivered",
};

export default function DriverApp({
  drivers,
  customers,
  helpers,
  deliveries,
  setDeliveries,
  openDebts,
  allDeliveries,
  claimDelivery,
  unclaimDelivery,
  updateStatus,
  submitPartialDelivery,
  markDelivered,
  saveReceiptCheck,
  watchScanner,
  resolveMissingCrates,
  collectMissingCrates,
  collectEmptyCrates,
  updateDriverLocation,
  addStockCount,
  stockCounts,
  availableStock,
}) {
  const [driverId, setDriverId] = useState(null);
  const [claimingId, setClaimingId] = useState(null);
  const [pickedHelpers, setPickedHelpers] = useState([]);
  const [openStop, setOpenStop] = useState(null);
  const [dc, setDc] = useState("");
  const [extraDelivered, setExtraDelivered] = useState("");
  const [emptyPickedUp, setEmptyPickedUp] = useState("");
  const [emptyLeft, setEmptyLeft] = useState("");
  const [stopPhotos, setStopPhotos] = useState([]);
  const [stopVideo, setStopVideo] = useState(null);
  const [missingEggs, setMissingEggs] = useState("");
  const [missingCrates, setMissingCrates] = useState("");
  const [backorderCrates, setBackorderCrates] = useState("");
  const [signatureUrl, setSignatureUrl] = useState(null);
  const [signatureSkipped, setSignatureSkipped] = useState(false);
  // Receipts already checked, by delivery. Kept on the device so closing the
  // app halfway through a stop doesn't make the driver start over.
  const [receiptChecks, setReceiptChecks] = useState(() => {
    try { return JSON.parse(localStorage.getItem("receiptChecks") || "{}"); } catch { return {}; }
  });
  const setReceiptCheck = (id, check) =>
    setReceiptChecks((prev) => {
      const next = Object.fromEntries(Object.entries({ ...prev, [id]: check }).filter(([, c]) => c).slice(-40));
      try { localStorage.setItem("receiptChecks", JSON.stringify(next)); } catch { /* storage full */ }
      return next;
    });
  const [busy, setBusy] = useState(false);
  const [offlineToast, setOfflineToast] = useState(null);

  const clearStopForm = () => {
    setDc("");
    setExtraDelivered("");
    setEmptyPickedUp("");
    setEmptyLeft("");
    setStopPhotos([]);
    setStopVideo(null);
    setMissingEggs("");
    setMissingCrates("");
    setBackorderCrates("");
    setSignatureUrl(null);
    setSignatureSkipped(false);
  };
  // Going back and opening a different customer must start with a blank form,
  // or the first customer's photos and numbers get saved to the second.
  const formFor = useRef(null);
  const openStopScreen = (id) => {
    if (formFor.current !== id) clearStopForm();
    formFor.current = id;
    setOpenStop(id);
  };

  // Anything the driver did offline is remembered here (and in localStorage,
  // so it survives the 5-second refresh, app restarts and reconnecting).
  // The screen always shows the driver's own progress until the server has
  // actually caught up — it can never jump backwards.
  //   local[id]  = { status, at }        e.g. { status: "delivered", at: "…" }
  //   claims[id] = { driverId, helperIds } for deliveries claimed offline
  const loadLocal = (key) => { try { return JSON.parse(localStorage.getItem(key) || "{}"); } catch { return {}; } };
  const [optimisticStatus, setOptimisticStatusRaw] = useState(() => loadLocal("optimisticStatus"));
  const setOptimisticStatus = (updater) => {
    setOptimisticStatusRaw((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      try { localStorage.setItem("optimisticStatus", JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const markLocal = (id, status) =>
    setOptimisticStatus((s) => ({ ...s, [id]: { status, at: new Date().toISOString() } }));
  const [optimisticClaims, setOptimisticClaimsRaw] = useState(() => loadLocal("optimisticClaims"));
  const setOptimisticClaims = (updater) => {
    setOptimisticClaimsRaw((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      try { localStorage.setItem("optimisticClaims", JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const showOfflineToast = useCallback((msg) => {
    setOfflineToast(msg);
    setTimeout(() => setOfflineToast(null), 6000);
  }, []);

  const withOfflineQueue = useCallback(
    (actionName, fn) =>
      async (...args) => {
        try {
          return await fn(...args);
        } catch (err) {
          if (looksOffline(err)) {
            await queueAction(actionName, args);
            // Optimistically update local delivery state so the driver can
            // continue the delivery flow without waiting for real signal.
            if (actionName === "updateStatus" && setDeliveries) {
              const [deliveryId, newStatus] = args;
              setDeliveries((prev) =>
                prev.map((d) =>
                  d.id === deliveryId
                    ? { ...d, status: newStatus, ...(newStatus === "in_transit" ? { started_at: new Date().toISOString() } : newStatus === "arrived" ? { arrived_at: new Date().toISOString() } : {}) }
                    : d
                )
              );
            }
            showOfflineToast("No signal. Saved on this device, it will send by itself when you're back online.");
            return "__queued__";
          }
          throw err;
        }
      },
    [showOfflineToast, setDeliveries]
  );
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const [collectingDebtId, setCollectingDebtId] = useState(null);
  const [collectingDebtType, setCollectingDebtType] = useState(null); // "missing" | "empty"
  const [collectAmount, setCollectAmount] = useState("");
  const [collectPhoto, setCollectPhoto] = useState(null);

  // Shared card for a single open crate debt — used both in the top
  // banner and the detailed list further down, so the same photo+amount
  // evidence flow is available everywhere, regardless of which driver
  // originally created the debt. `kind` distinguishes a missing-crates debt
  // from an empty-crates-left debt, since both key off a delivery id and
  // could otherwise collide in the collectingDebtId/collectingDebtType state.
  const renderDebtCard = (debt, busyState, setBusyState, kind = "missing") => {
    const c = customers.find((x) => x.id === debt.customer_id);
    const isCollecting = collectingDebtId === debt.id && collectingDebtType === kind;
    const owed = kind === "missing" ? debt.missing_crates : debt.empty_crates_left;
    const collectFn = kind === "missing" ? collectMissingCrates : collectEmptyCrates;
    const label = kind === "missing" ? "Collected the crates" : "Picked up the empty crates";
    const owedText = kind === "missing" ? `Owes ${owed} crate${owed !== 1 ? "s" : ""}` : `${owed} empty crate${owed !== 1 ? "s" : ""} left there`;
    return (
      <div key={debt.id} style={{ background: "#FBEAE6", border: `1.5px solid ${T.red}`, borderRadius: 12, padding: 14 }}>
        <div style={{ fontWeight: 800, fontSize: 14 }}>{c ? c.name : "…"}</div>
        <div style={{ fontSize: 12, color: T.mute, marginBottom: 10 }}>
          {owedText}
          {c && c.area ? ` · ${c.area}` : ""}
        </div>

        {!isCollecting ? (
          <Btn
            small
            full
            kind="green"
            onClick={() => {
              setCollectingDebtId(debt.id);
              setCollectingDebtType(kind);
              setCollectAmount("");
              setCollectPhoto(null);
            }}
          >
            {label}
          </Btn>
        ) : (
          <div style={{ background: "#fff", borderRadius: 10, padding: 12, border: `1.5px solid ${T.line}` }}>
            <div style={{ marginBottom: 10 }}>
              <NumInput
                label={`How many crates? (${owed} owed)`}
                value={collectAmount}
                onChange={setCollectAmount}
                width={120}
              />
            </div>
            <div style={{ marginBottom: 12 }}>
              <MediaCapture
                photos={collectPhoto ? [collectPhoto] : []}
                onAddPhoto={(url) => setCollectPhoto(url)}
                onRemovePhoto={() => setCollectPhoto(null)}
                video={null}
                onSetVideo={() => {}}
                onRemoveVideo={() => {}}
                upload={uploadPhoto}
                maxPhotos={1}
                label="Photo of the crates (required)"
              />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <Btn kind="ghost" small onClick={() => { setCollectingDebtId(null); setCollectingDebtType(null); }}>
                Cancel
              </Btn>
              <Btn
                small
                kind="green"
                full
                disabled={busyState || collectAmount === "" || Number(collectAmount) <= 0 || !collectPhoto}
                onClick={async () => {
                  setBusyState(true);
                  await collectFn(debt.id, driverId, Number(collectAmount), collectPhoto);
                  setBusyState(false);
                  setCollectingDebtId(null);
                  setCollectingDebtType(null);
                  setCollectAmount("");
                  setCollectPhoto(null);
                }}
              >
                {busyState ? "Saving…" : "Confirm collected"}
              </Btn>
            </div>
          </div>
        )}
      </div>
    );
  };
  const [stockForm, setStockForm] = useState({
    morning: { small: "", medium: "", large: "", photo: null, video: null },
    evening: { small: "", medium: "", large: "", photo: null, video: null },
  });
  const [stockBusy, setStockBusy] = useState(false);

  // Keep a stable reference to updateDriverLocation — App.jsx redefines this
  // function on every render (including its own 5-second polling refresh),
  // so putting it directly in the effect below would tear down and restart
  // the location watch constantly, causing repeated permission prompts.
  const updateDriverLocationRef = useRef(updateDriverLocation);
  useEffect(() => {
    updateDriverLocationRef.current = updateDriverLocation;
  }, [updateDriverLocation]);

  // (Queued actions are replayed ONLY by App.jsx's processQueue. DriverApp
  // used to run its own replay loop, which deleted queued "Mark delivered"
  // items without sending them — the cause of deliveries reverting.)

  // Drop a local override only once the server has caught up to (or passed)
  // it. A lower server status never wins over what the driver already did.
  const STATUS_ORDER = { pending: 0, in_transit: 1, arrived: 2, delivered: 3 };
  const localStatusOf = (v) => (typeof v === "string" ? v : v && v.status);
  useEffect(() => {
    setOptimisticStatus((current) => {
      const updated = { ...current };
      let changed = false;
      for (const id of Object.keys(updated)) {
        const real = deliveries.find((d) => d.id === id);
        if (!real) continue;
        if ((STATUS_ORDER[real.status] ?? 0) >= (STATUS_ORDER[localStatusOf(updated[id])] ?? 0)) {
          delete updated[id];
          changed = true;
        }
      }
      return changed ? updated : current;
    });
    setOptimisticClaims((current) => {
      const updated = { ...current };
      let changed = false;
      for (const id of Object.keys(updated)) {
        const real = deliveries.find((d) => d.id === id);
        if (real && real.driver_id) { delete updated[id]; changed = true; } // server has a driver now
      }
      return changed ? updated : current;
    });
  }, [deliveries]);

  // Quietly report this driver's live position while they're logged in —
  // only works while this screen is open and the phone is unlocked.
  //
  // Uses an active poll (ask for a fresh position every 20s) rather than
  // watchPosition's continuous stream — on Android's WebView, watchPosition
  // can silently stop delivering updates after the first reading (a known
  // OS/battery-optimization quirk), leaving the pin frozen forever. Actively
  // re-asking on a timer sidesteps that.
  useEffect(() => {
    if (!driverId || !("geolocation" in navigator)) return;

    const poll = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          updateDriverLocationRef.current(driverId, pos.coords.latitude, pos.coords.longitude);
        },
        (err) => console.error("Location error:", err.message),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
      );
    };

    poll(); // fire immediately, don't wait for the first interval tick
    const intervalId = setInterval(poll, 20000);
    return () => clearInterval(intervalId);
  }, [driverId]);


  if (!driverId) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 24 }}>
        <div style={{ textAlign: "center", fontWeight: 800, fontSize: 18, marginBottom: 8 }}>
          Who is driving today?
        </div>
        {drivers.map((d) => (
          <button
            key={d.id}
            onClick={() => {
              setDriverId(d.id);
              tagAsDriver(d.id);
            }}
            style={{
              padding: "18px 0",
              borderRadius: 12,
              border: `1.5px solid ${T.line}`,
              background: T.card,
              fontSize: 17,
              fontWeight: 800,
              color: T.ink,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {d.name}
          </button>
        ))}
      </div>
    );
  }

  const drv = drivers.find((d) => d.id === driverId);
  // Helpers already riding with another driver on an unfinished delivery — hide them
  // from the picker so two drivers can't claim the same helper at once.
  const busyHelperIds = new Set(
    deliveries
      .filter((d) => d.driver_id && d.driver_id !== driverId && d.status !== "delivered")
      .flatMap((d) => d.helper_ids || [])
  );
  const pickableHelpers = helpers.filter((h) => !busyHelperIds.has(h.id));
  // The driver's view = server data + anything they did offline
  const view = deliveries.map((d) => {
    let v = d;
    const claim = optimisticClaims[d.id];
    if (claim && !v.driver_id) v = { ...v, driver_id: claim.driverId, helper_ids: claim.helperIds || [] };
    const o = optimisticStatus[d.id];
    const ls = localStatusOf(o);
    if (ls && (STATUS_ORDER[ls] ?? 0) > (STATUS_ORDER[v.status] ?? 0)) {
      v = { ...v, status: ls };
      if (ls === "in_transit" && o && o.at && !v.started_at) v.started_at = o.at; // keeps the 2-min lock
    }
    return v;
  });
  // Sort available by sort_order so the queue is always in admin-defined order
  const available = view
    .filter((d) => !d.driver_id && d.status === "pending")
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  const myStops = view
    .filter((d) => d.driver_id === driverId)
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  const pending = myStops.filter((d) => d.status !== "delivered");
  const done = myStops.filter((d) => d.status === "delivered");
  const stop = myStops.find((d) => d.id === openStop);
  // Starred-first gate: if admin starred any stops and they're not all delivered yet,
  // only those show in the queue. Once all starred are done, the rest unlock.
  const starredIncomplete = view.filter((d) => d.is_starred && d.status !== "delivered");
  const hasActiveStarred = starredIncomplete.length > 0;
  const queueSource = hasActiveStarred ? available.filter((d) => d.is_starred) : available;

  // Allow up to 2 active stops at once. Only reveal the next queue slot when
  // the driver completes one — never just because they claimed it.
  const MAX_ACTIVE = 2;
  const slotsAvailable = Math.max(0, MAX_ACTIVE - pending.length);
  const nextInQueue = queueSource.slice(0, slotsAvailable); // 0, 1 or 2 items
  const claiming = nextInQueue.find((d) => d.id === claimingId) || null;

  const toggleHelper = (id) => {
    setPickedHelpers((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= 2) return cur; // capped at 2
      return [...cur, id];
    });
  };

  // ---- Claiming a delivery: pick 0-2 helpers, then confirm ----
  if (claiming) {
    const c = customers.find((x) => x.id === claiming.customer_id);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Btn kind="ghost" small onClick={() => { setClaimingId(null); setPickedHelpers([]); }}>
          ← Back
        </Btn>
        <div style={{ background: T.card, border: `1.5px solid ${T.line}`, borderRadius: 16, padding: 18 }}>
          <div style={{ fontWeight: 900, fontSize: 22, letterSpacing: "-0.02em" }}>{c ? c.name : "…"}</div>
          <div style={{ fontSize: 13, color: T.mute, marginBottom: 4 }}>{c && c.area}</div>
          {c && c.address && <div style={{ fontSize: 12, color: T.mute, marginBottom: 12 }}>📍 {c.address}</div>}
          <div style={{ background: T.ink, color: "#fff", borderRadius: 14, padding: "14px 16px", fontSize: 18, fontWeight: 900, marginBottom: 18 }}>
            {fmtQty(claiming.crates_assigned, claiming.eggs_assigned)}
            {sizesLine(claiming) && <div style={{ fontSize: 13, fontWeight: 600, color: "#B9B9B2", marginTop: 4 }}>{sizesLine(claiming)}</div>}
            {claiming.price_due > 0 && <div style={{ fontSize: 14, fontWeight: 800, color: T.yolk, marginTop: 6 }}>Price: ₦{Number(claiming.price_due).toLocaleString("en-NG")}</div>}
          </div>

          <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>
            Bringing anyone with you? (up to 2, optional)
          </div>
          {pickableHelpers.length === 0 ? (
            <div style={{ fontSize: 13, color: T.mute, marginBottom: 16 }}>
              {helpers.length === 0
                ? "No helpers added yet — ask the Admin to add names in Manage."
                : "Everyone's out with another driver right now."}
            </div>
          ) : (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 18 }}>
              {pickableHelpers.map((h) => {
                const picked = pickedHelpers.includes(h.id);
                return (
                  <button
                    key={h.id}
                    onClick={() => toggleHelper(h.id)}
                    style={{
                      padding: "9px 14px",
                      borderRadius: 999,
                      border: `1.5px solid ${picked ? T.ink : T.line}`,
                      background: picked ? T.greenBg : "#fff",
                      color: T.ink,
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {picked ? "✓ " : ""}{h.name}
                  </button>
                );
              })}
            </div>
          )}

          <Btn
            full
            kind="green"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await withOfflineQueue("claimDelivery", claimDelivery)(claiming.id, driverId, pickedHelpers);
                if (result === "__queued__") {
                  // Claimed offline — keep it on my route until the server confirms
                  setOptimisticClaims((c) => ({ ...c, [claiming.id]: { driverId, helperIds: pickedHelpers } }));
                } else if (!result) {
                  alert("Someone else just claimed this delivery. Pick another one.");
                }
                setClaimingId(null);
                setPickedHelpers([]);
              } catch {
                alert("Could not claim — please try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Claiming…" : "Claim this delivery"}
          </Btn>
        </div>
      </div>
    );
  }

  // ---- Stop detail (claimed by me) ----
  if (stop) {
    const c = customers.find((x) => x.id === stop.customer_id);
    const name = c ? c.name : "this customer";
    const stopHelperNames = (stop.helper_ids || []).map((id) => (helpers.find((h) => h.id === id) || {}).name).filter(Boolean);

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Btn kind="ghost" small onClick={() => setOpenStop(null)}>
          ← Back to route
        </Btn>
        <div style={{ background: T.card, border: `1.5px solid ${T.line}`, borderRadius: 16, padding: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div>
              <div style={{ fontWeight: 900, fontSize: 22, letterSpacing: "-0.02em" }}>{name}</div>
              <div style={{ fontSize: 13, color: T.mute, marginBottom: 2 }}>{c && c.area}</div>
              {c && c.address && <div style={{ fontSize: 12, color: T.mute, marginBottom: 6 }}>📍 {c.address}</div>}
            </div>
            <Tag color={T.mute} bg={T.tan}>
              {STATUS_LABEL[stop.status]}
            </Tag>
          </div>
          {stopHelperNames.length > 0 && (
            <div style={{ fontSize: 12, color: T.mute, marginBottom: 6 }}>With {stopHelperNames.join(", ")}</div>
          )}
          {c && c.phone && (
            <a href={`tel:${c.phone}`} style={{ fontSize: 15, fontWeight: 800, color: T.ink, display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44 }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg>
              Call {c.phone}
            </a>
          )}
          <div
            style={{
              background: T.ink,
              color: "#fff",
              borderRadius: 14,
              padding: "14px 16px",
              fontSize: 18,
              fontWeight: 900,
              margin: "12px 0 18px",
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 800, color: T.yolk, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>Assigned</div>
            {fmtQty(stop.crates_assigned, stop.eggs_assigned)}
            {sizesLine(stop) && <div style={{ fontSize: 13, fontWeight: 600, color: "#B9B9B2", marginTop: 4 }}>{sizesLine(stop)}</div>}
            {stop.price_due > 0 && <div style={{ fontSize: 14, fontWeight: 800, color: T.yolk, marginTop: 6 }}>Price: ₦{Number(stop.price_due).toLocaleString("en-NG")}</div>}
          </div>

          {stop.status === "pending" && (
            <Btn
              full
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const result = await withOfflineQueue("updateStatus", updateStatus)(stop.id, "in_transit", { driver_id: driverId, customer_id: stop.customer_id });
                  if (result === "__queued__") {
                    markLocal(stop.id, "in_transit");
                  }
                } catch {} finally { setBusy(false); }
              }}
            >
              {busy ? "Starting…" : `Start route to ${name}`}
            </Btn>
          )}

          {stop.status === "in_transit" && tick >= 0 && (() => {
            const startedAt = stop.started_at ? new Date(stop.started_at) : null;
            const minsElapsed = startedAt ? (Date.now() - startedAt.getTime()) / 60000 : 999;
            const locked = minsElapsed < 2;
            const secsLeft = locked ? Math.ceil((2 - minsElapsed) * 60) : 0;
            return (
              <Btn
                full
                disabled={busy || locked}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const result = await withOfflineQueue("updateStatus", updateStatus)(stop.id, "arrived", { driver_id: driverId, customer_id: stop.customer_id });
                    if (result === "__queued__") {
                      markLocal(stop.id, "arrived");
                    }
                  } catch {} finally { setBusy(false); }
                }}
              >
                {busy ? "Updating…" : locked ? `Arrived at customer's location (wait ${secsLeft}s)` : "Arrived at customer's location"}
              </Btn>
            );
          })()}

          {stop.status === "arrived" && (() => {
            const alreadyDelivered = stop.crates_delivered || 0;
            const remaining = Math.max(0, stop.crates_assigned - alreadyDelivered);
            const thisVisit = dc === "" ? 0 : Number(dc);
            const projectedTotal = alreadyDelivered + thisVisit;
            const isFinalVisit = projectedTotal >= stop.crates_assigned && thisVisit > 0;
            const receiptRequired = !c || c.requires_receipt !== false;
            const receipt = receiptChecks[stop.id];

            // Receipt first: the crate form stays closed until it's checked
            if (receiptRequired && !receipt) {
              return (
                <ReceiptStep
                  key={stop.id}
                  stop={stop}
                  watchScanner={watchScanner}
                  onSave={(check) => saveReceiptCheck(stop.id, check, { driver_id: driverId, customer_id: stop.customer_id })}
                  onPass={(check) => setReceiptCheck(stop.id, check)}
                />
              );
            }

            return (
              <>
                {receipt && receipt.scanOff && (
                  <div style={{ marginBottom: 12 }}><ScannerOffBanner>Your receipt photos are saved. Carry on with the delivery.</ScannerOffBanner></div>
                )}
                {receipt && (
                  <div style={{ background: receipt.ok || receipt.scanOff ? T.greenBg : "#FBEAE6", color: receipt.ok || receipt.scanOff ? "#2F5E14" : T.red, borderRadius: 14, padding: "6px 6px 6px 14px", minHeight: 48, fontSize: 14, fontWeight: 800, marginBottom: 18, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <span>{receipt.scanOff ? `Receipt saved: ${naira(receipt.paid)}` : receipt.ok ? `Receipt checked: ${naira(receipt.paid)}` : `Paid ${naira(receipt.paid)}. Boss said go ahead.`}</span>
                    <button onClick={() => setReceiptCheck(stop.id, null)} style={{ minHeight: 40, padding: "0 12px", border: "none", background: "none", color: "inherit", fontFamily: "inherit", fontSize: 14, fontWeight: 800, textDecoration: "underline", cursor: "pointer" }}>Redo</button>
                  </div>
                )}
                {alreadyDelivered > 0 && (
                  <div style={{ background: T.greenBg, borderRadius: 12, padding: "10px 14px", fontSize: 14, fontWeight: 700, marginBottom: 14 }}>
                    Already dropped off: {alreadyDelivered} of {stop.crates_assigned} crates
                  </div>
                )}

                <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>
                  Crates of egg delivered
                  <span style={{ color: T.mute, fontWeight: 600 }}> (max {remaining})</span>
                </div>
                <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
                  <NumInput
                    label="Crates this trip"
                    value={dc}
                    onChange={(v) => {
                      if (v === "") return setDc("");
                      const n = Number(v);
                      setDc(n > remaining ? String(remaining) : v);
                    }}
                    width={120}
                  />
                  <NumInput label="Extra delivered" value={extraDelivered} onChange={setExtraDelivered} width={120} decimal fractions />
                </div>

                <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>Empty crate exchange at this stop</div>
                <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
                  <NumInput label="Picked up" value={emptyPickedUp} onChange={setEmptyPickedUp} width={110} />
                  <NumInput label="Left with customer" value={emptyLeft} onChange={setEmptyLeft} width={140} />
                </div>

                <div style={{ marginBottom: 18 }}>
                  <MediaCapture
                    photos={stopPhotos}
                    onAddPhoto={(url) => setStopPhotos((p) => [...p, url])}
                    onRemovePhoto={(i) => setStopPhotos((p) => p.filter((_, idx) => idx !== i))}
                    video={null}
                    onSetVideo={() => {}}
                    onRemoveVideo={() => {}}
                    upload={uploadPhoto}
                    maxPhotos={5}
                    label="Photos at this stop (at least 1 required)"
                  />
                </div>

                {!isFinalVisit && thisVisit > 0 && (
                  <div style={{ fontSize: 12, color: T.mute, marginBottom: 12 }}>
                    That leaves {stop.crates_assigned - projectedTotal} crates still to bring — this will be saved as a partial drop-off. No signature needed yet.
                  </div>
                )}

                {isFinalVisit && (
                  <>
                    <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
                      <NumInput label="Returned Cracked" value={missingCrates} onChange={setMissingCrates} width={120} />
                      <NumInput label="Crates owed to customer (short of eggs)" value={backorderCrates} onChange={setBackorderCrates} width={220} />
                    </div>

                    <div style={{ marginBottom: 18 }}>
                      <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>Customer signature</div>
                      {signatureSkipped ? (
                        <div style={{ fontSize: 13, color: T.mute, fontWeight: 600 }}>
                          Skipped — customer not available.{" "}
                          <button
                            onClick={() => setSignatureSkipped(false)}
                            style={{ background: "none", border: "none", color: T.ink, fontWeight: 700, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit", padding: 0 }}
                          >
                            Undo
                          </button>
                        </div>
                      ) : signatureUrl ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          {signatureUrl.startsWith("pending://") ? (
                            <span style={{ fontSize: 14, fontWeight: 800, color: "#2F5E14" }}>Signature saved</span>
                          ) : (
                            <img src={signatureUrl} alt="customer signature" style={{ width: 110, height: 46, objectFit: "contain", background: "#fff", border: `1.5px solid ${T.line}`, borderRadius: 6 }} />
                          )}
                          <Btn kind="ghost" small onClick={() => setSignatureUrl(null)}>
                            Redo
                          </Btn>
                        </div>
                      ) : (
                        <>
                          <SignaturePad upload={uploadPhoto} onCapture={setSignatureUrl} />
                          <button
                            onClick={() => setSignatureSkipped(true)}
                            style={{ marginTop: 8, background: "none", border: "none", color: T.mute, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline" }}
                          >
                            Customer not available to sign
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}

                {hasPendingPhoto([stopPhotos, signatureUrl]) && (
                  <div style={{ fontSize: 13, color: "#2F5E14", fontWeight: 700, marginBottom: 10, textAlign: "center", lineHeight: 1.4 }}>
                    Photos are saved on this device. You can finish the stop now, they upload by themselves.
                  </div>
                )}
                <Btn
                  full
                  kind="green"
                  disabled={
                    busy ||
                    thisVisit <= 0 ||
                    stopPhotos.length === 0 ||
                    (isFinalVisit && !signatureUrl && !signatureSkipped)
                  }
                  onClick={async () => {
                    setBusy(true);
                    const crateExchange = {
                      extra: extraDelivered === "" ? 0 : Number(extraDelivered),
                      backorder: backorderCrates === "" ? 0 : Number(backorderCrates),
                      emptyPickedUp: emptyPickedUp === "" ? 0 : Number(emptyPickedUp),
                      emptyLeft: emptyLeft === "" ? 0 : Number(emptyLeft),
                    };
                    try {
                      if (isFinalVisit) {
                        await markDelivered(
                          stop.id,
                          thisVisit,
                          stopPhotos,
                          stopVideo,
                          missingEggs === "" ? 0 : Number(missingEggs),
                          missingCrates === "" ? 0 : Number(missingCrates),
                          signatureUrl,
                          { bigLarge: 0, smallLarge: 0, medium: 0, pullet: 0 },
                          receipt ? receipt.paid : 0,
                          receipt ? receipt.photos[0] || null : null,
                          crateExchange,
                          { driver_id: driverId, customer_id: stop.customer_id },
                          receipt ? receipt.photos : []
                        );
                      } else {
                        await submitPartialDelivery(stop.id, thisVisit, stopPhotos, stopVideo, crateExchange, {
                          driver_id: driverId,
                          customer_id: stop.customer_id,
                        });
                      }
                    } catch (e) {
                      console.warn("Submit failed:", e.message);
                    } finally {
                      setBusy(false);
                      // Set optimistic status immediately so the stop shows ✅
                      // even if Supabase hasn't confirmed yet. Persisted in
                      // localStorage so it survives loadAll() refreshes.
                      if (isFinalVisit) {
                        markLocal(stop.id, "delivered");
                      }
                      setOpenStop(null);
                      clearStopForm();
                    }
                  }}
                >
                  {busy ? "Saving…" : isFinalVisit ? "✓ Mark delivered" : "Save partial delivery"}
                </Btn>
                {thisVisit <= 0 && (
                  <div style={{ fontSize: 12, color: T.mute, textAlign: "center", marginTop: 8 }}>
                    Enter how many crates you're dropping off this trip
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>
    );
  }

  // ---- Main screen: available pool + my claimed route ----
  const crateIssues = (() => {
    const byCustomer = {};
    openDebts
      .forEach((d) => {
        const key = d.customer_id;
        if (!byCustomer[key]) byCustomer[key] = { customerId: key, owed: 0, owedDeliveryIds: [], backorder: 0, emptyLeft: 0, emptyLeftDate: null, emptyLeftDeliveryId: null };
        byCustomer[key].owed += Number(d.missing_crates || 0);
        byCustomer[key].owedDeliveryIds.push(d.id);
      });
    (allDeliveries || [])
      .forEach((d) => {
        const key = d.customer_id;
        if (Number(d.backorder_crates || 0) > 0) {
          if (!byCustomer[key]) byCustomer[key] = { customerId: key, owed: 0, owedDeliveryIds: [], backorder: 0, emptyLeft: 0, emptyLeftDate: null, emptyLeftDeliveryId: null };
          byCustomer[key].backorder += Number(d.backorder_crates);
        }
        if (Number(d.empty_crates_left || 0) > 0) {
          if (!byCustomer[key]) byCustomer[key] = { customerId: key, owed: 0, owedDeliveryIds: [], backorder: 0, emptyLeft: 0, emptyLeftDate: null, emptyLeftDeliveryId: null };
          // keep only the most recent stop's snapshot for this customer
          if (!byCustomer[key].emptyLeftDate || d.delivery_date > byCustomer[key].emptyLeftDate) {
            byCustomer[key].emptyLeft = Number(d.empty_crates_left);
            byCustomer[key].emptyLeftDate = d.delivery_date;
            byCustomer[key].emptyLeftDeliveryId = d.id;
          }
        }
      });
    return Object.values(byCustomer)
      .map((c) => ({ ...c, name: (customers.find((x) => x.id === c.customerId) || {}).name || "a customer" }))
      .filter((c) => c.owed > 0 || c.backorder > 0 || c.emptyLeft > 0);
  })();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {offlineToast && (
        <div style={{
          background: "#1a2a0a", color: "#c8f080", fontSize: 13, fontWeight: 600,
          padding: "10px 14px", borderRadius: 10,
        }}>
          {offlineToast}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontWeight: 900, fontSize: 24, letterSpacing: "-0.02em" }}>{drv ? drv.name : ""}</div>
        <Btn kind="ghost" small onClick={() => setDriverId(null)}>
          Switch
        </Btn>
      </div>

      {crateIssues.length > 0 && (
        <div style={{ background: "#FBEAE6", border: "1.5px solid #E9B3A6", borderRadius: 16, padding: "14px 16px" }}>
          <div style={{ fontWeight: 800, color: T.red, fontSize: 15, marginBottom: 6, display: "flex", alignItems: "center", gap: 8 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l10 18H2z" /><path d="M12 10v4M12 18h.01" /></svg>
            Crates owed / missing
          </div>
          {crateIssues.map((c) => (
            <div key={c.customerId} style={{ marginTop: 8 }}>
              <div style={{ fontSize: 14, color: "#9A2F18", fontWeight: 600, marginBottom: 6 }}>
                {c.name}
                {c.owed > 0 && ` · ${c.owed} crate${c.owed !== 1 ? "s" : ""} owed back`}
                {c.backorder > 0 && ` · ${c.backorder} backordered`}
                {c.emptyLeft > 0 && ` · ${c.emptyLeft} empty crate${c.emptyLeft !== 1 ? "s" : ""} left`}
              </div>
              {c.owed > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: c.emptyLeft > 0 ? 8 : 0 }}>
                  {openDebts
                    .filter((debt) => c.owedDeliveryIds.includes(debt.id))
                    .map((debt) => renderDebtCard(debt, busy, setBusy, "missing"))}
                </div>
              )}
              {c.emptyLeft > 0 &&
                renderDebtCard({ id: c.emptyLeftDeliveryId, customer_id: c.customerId, empty_crates_left: c.emptyLeft }, busy, setBusy, "empty")}
            </div>
          ))}
        </div>
      )}

      {/* Next in queue — shows up to 2 stops, unlocks only when a slot is free */}
      <div>
        <div style={{ fontSize: 14, fontWeight: 800, color: "#5E5E58", marginBottom: 10 }}>
          {hasActiveStarred ? "⭐ Priority stops" : "Next"} {nextInQueue.length > 0 ? `(${queueSource.length} in queue)` : "delivery"}
        </div>
        {nextInQueue.length === 0 && (
          <div style={{ textAlign: "center", color: T.mute, fontSize: 14, padding: 20, background: T.card, borderRadius: 16, border: `1.5px solid ${T.line}` }}>
            {pending.length >= MAX_ACTIVE
              ? `Complete a delivery to unlock the next stop.`
              : hasActiveStarred && queueSource.length === 0
                ? "Priority stops are in progress — more will unlock when they're done."
                : available.length === 0
                  ? myStops.length > 0 ? "All deliveries complete — great work!" : "Nothing assigned yet — check back soon."
                  : "Nothing available right now."}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {nextInQueue.map((d, i) => {
            const c = customers.find((x) => x.id === d.customer_id);
            const first = i === 0;
            return (
              <button
                key={d.id}
                onClick={() => setClaimingId(d.id)}
                className="tap-card"
                style={{
                  textAlign: "left",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: first ? "18px" : "16px 18px",
                  borderRadius: 16,
                  border: first ? "none" : `1.5px solid ${T.line}`,
                  background: first ? T.ink : T.card,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  width: "100%",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: first ? T.yolk : T.yolkDark, marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                    {first ? "Up next" : "Also available"}
                  </div>
                  <div style={{ fontWeight: 900, fontSize: first ? 20 : 17, color: first ? "#fff" : T.ink }}>{c ? c.name : "…"}</div>
                  <div style={{ fontSize: 14, color: first ? "#B9B9B2" : T.mute, marginTop: 2 }}>
                    {c && c.area ? `${c.area} · ` : ""}
                    {fmtQty(d.crates_assigned, d.eggs_assigned)}
                  </div>
                </div>
                <div
                  style={{
                    flex: "none",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontWeight: 900,
                    fontSize: 15,
                    color: T.ink,
                    ...(first ? { background: T.yolk, height: 44, padding: "0 16px", borderRadius: 12 } : {}),
                  }}
                >
                  Start{ArrowIcon}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* My route */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: "#5E5E58" }}>
            My route ({done.length}/{myStops.length})
          </div>
          {myStops.length > 0 && myStops.length <= 14 && (
            <div style={{ display: "flex", gap: 4 }}>
              {myStops.map((d) => <StatusEgg key={d.id} status={d.status} size={13} />)}
            </div>
          )}
        </div>


        {myStops.length === 0 && (
          <div style={{ textAlign: "center", color: T.mute, fontSize: 14, padding: 20 }}>
            You haven't claimed any deliveries yet.
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {myStops.map((d) => {
            const c = customers.find((x) => x.id === d.customer_id);
            const isDone = d.status === "delivered";
            const canReturn = d.status === "pending" && (d.crates_delivered || 0) === 0;
            const helperNames = (d.helper_ids || []).map((id) => (helpers.find((h) => h.id === id) || {}).name).filter(Boolean);
            return (
              <div
                key={d.id}
                style={{
                  borderRadius: 16,
                  border: `1.5px solid ${isDone ? "#BFE08A" : T.line}`,
                  background: isDone ? "#F4FBE6" : T.card,
                  overflow: "hidden",
                }}
              >
                <button
                  onClick={() => {
                    if (!isDone) {
                      openStopScreen(d.id);
                      setDc("");
                      setExtraDelivered("");
                      setEmptyPickedUp("");
                      setEmptyLeft("");
                      setBackorderCrates("");
                      setStopPhotos([]);
                      setStopVideo(null);
                    }
                  }}
                  style={{
                    textAlign: "left",
                    display: "flex",
                    alignItems: "center",
                    gap: 14,
                    padding: "14px 16px",
                    border: "none",
                    background: "none",
                    cursor: isDone ? "default" : "pointer",
                    fontFamily: "inherit",
                    width: "100%",
                  }}
                >
                  <StatusEgg status={d.status} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 15, color: T.ink }}>{c ? c.name : "…"}</div>
                    <div style={{ fontSize: 13, color: T.mute }}>
                      {c && c.area ? `${c.area} · ` : ""}
                      {fmtQty(d.crates_assigned, d.eggs_assigned)}
                      {!isDone && ` · ${STATUS_LABEL[d.status]}`}
                      {helperNames.length > 0 && ` · with ${helperNames.join(", ")}`}
                    </div>
                  </div>
                  {!isDone && (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={T.mute} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "none" }}>
                      <path d="M9 5l7 7-7 7" />
                    </svg>
                  )}
                </button>
                {canReturn && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`Return this delivery to ${c ? c.name : "the customer"} back to the pool? Any other driver can claim it.`)) {
                        unclaimDelivery(d.id, driverId);
                      }
                    }}
                    style={{
                      width: "100%",
                      minHeight: 44,
                      padding: "0 16px",
                      border: "none",
                      borderTop: `1px dashed ${T.line}`,
                      background: "#FAFAF8",
                      color: T.mute,
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    ↩ Claimed by accident? Return this delivery
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {myStops.length > 0 && pending.length === 0 && (() => {
          const totalPickedUp = myStops.reduce((s, d) => s + Number(d.empty_crates_picked_up || 0), 0);
          const totalLeft = myStops.reduce((s, d) => s + Number(d.empty_crates_left || 0), 0);
          return (
            <div
              style={{
                background: T.greenBg,
                border: "1.5px solid #BFE08A",
                borderRadius: 16,
                padding: 18,
                textAlign: "center",
                marginTop: 10,
              }}
            >
              <div style={{ fontWeight: 800, color: T.green, marginBottom: 4 }}>All stops done ✓</div>
              <div style={{ fontSize: 13, color: T.mute }}>
                Empty crates picked up today: <b>{totalPickedUp}</b>
                {totalLeft > 0 && (
                  <>
                    {" · "}
                    <span style={{ color: T.red, fontWeight: 700 }}>{totalLeft} still left with customers</span>
                  </>
                )}
              </div>
            </div>
          );
        })()}
      </div>

      {/* Missing crates owed by customers — company-wide, any driver can collect */}
      {(() => {
        const allDebts = openDebts;
        if (allDebts.length === 0) return null;
        return (
          <div>
            <div style={{ fontSize: 13, fontWeight: 800, color: T.mute, marginBottom: 8 }}>
              Crates still owed by customers ({allDebts.length})
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {allDebts.map((debt) => renderDebtCard(debt, busy, setBusy))}
            </div>
          </div>
        );
      })()}

      {/* Warehouse counts — morning (start of shift) and evening (end of
          shift), each shared across all drivers, once per day per type */}
      {["morning", "evening"].map((type) => {
        const todayStr = new Date().toLocaleDateString("en-CA");
        const todayCount = (stockCounts || []).find((c) => c.work_date === todayStr && c.count_type === type);
        const label = type === "morning" ? "morning" : "end of shift";
        const question =
          type === "morning"
            ? "How many are left in the warehouse right now, before deliveries go out?"
            : "How many are left in the warehouse now that the shift is ending?";

        if (todayCount) {
          const who = (drivers.find((d) => d.id === todayCount.driver_id) || {}).name || "A driver";
          return (
            <div key={type} style={{ background: T.tan, border: `1.5px solid ${T.line}`, borderRadius: 12, padding: 14, opacity: 0.75 }}>
              <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 4, color: T.mute }}>
                {type === "morning" ? "Morning" : "End of shift"} count — done ✓
              </div>
              <div style={{ fontSize: 13, color: T.mute }}>
                {who} reported at{" "}
                {new Date(todayCount.created_at).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>
                Small: <b>{todayCount.amount_small ?? "—"}</b> · Medium: <b>{todayCount.amount_medium ?? "—"}</b> · Large: <b>{todayCount.amount_large ?? "—"}</b>
              </div>
              {todayCount.photo_url && (
                <a href={todayCount.photo_url} target="_blank" rel="noreferrer">
                  <img
                    src={todayCount.photo_url}
                    alt="warehouse proof"
                    style={{ width: 60, height: 60, objectFit: "cover", borderRadius: 8, border: `1.5px solid ${T.line}`, marginTop: 8 }}
                  />
                </a>
              )}
              {todayCount.video_url && (
                <div style={{ marginTop: 6 }}>
                  <a href={todayCount.video_url} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: T.ink, textDecoration: "underline" }}>
                    🎥 View proof video
                  </a>
                </div>
              )}
            </div>
          );
        }

        const s = stockForm[type];
        const setField = (field, value) => setStockForm((prev) => ({ ...prev, [type]: { ...prev[type], [field]: value } }));
        const filled = s.small !== "" && s.medium !== "" && s.large !== "" && s.photo;

        return (
          <div key={type} style={{ background: T.card, border: `1.5px solid ${T.line}`, borderRadius: 12, padding: 14 }}>
            <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 4 }}>Report {label} warehouse count</div>
            <div style={{ fontSize: 12, color: T.mute, marginBottom: 10 }}>{question} A photo is required as proof.</div>
            <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
              <NumInput label="Small" value={s.small} onChange={(v) => setField("small", v)} width={90} />
              <NumInput label="Medium" value={s.medium} onChange={(v) => setField("medium", v)} width={90} />
              <NumInput label="Large" value={s.large} onChange={(v) => setField("large", v)} width={90} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <MediaCapture
                photos={s.photo ? [s.photo] : []}
                onAddPhoto={(url) => setField("photo", url)}
                onRemovePhoto={() => setField("photo", null)}
                video={s.video}
                onSetVideo={(url) => setField("video", url)}
                onRemoveVideo={() => setField("video", null)}
                upload={uploadPhoto}
                maxPhotos={1}
                label="Photo proof (required)"
              />
            </div>
            <Btn
              small
              full
              onClick={async () => {
                if (!filled) return;
                setStockBusy(true);
                await addStockCount(driverId, type, Number(s.small), Number(s.medium), Number(s.large), s.photo, s.video);
                setStockBusy(false);
                setStockForm((prev) => ({ ...prev, [type]: { small: "", medium: "", large: "", photo: null, video: null } }));
              }}
              disabled={stockBusy || !filled}
            >
              {stockBusy ? "Saving…" : "Submit count"}
            </Btn>
          </div>
        );
      })}
    </div>
  );
}