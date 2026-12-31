import { useState } from "react";
import ReceiptPhotos from "./ReceiptPhotos";
import { T, Tag, fmtQty, fmtTime, fmtDateTime } from "./ui";

const money = (n) => `₦${Number(n || 0).toLocaleString("en-NG")}`;

const STATUS_LABEL = {
  pending: "Not started",
  in_transit: "On the way",
  arrived: "Arrived",
  delivered: "Delivered",
};
const STATUS_COLOR = {
  pending: ["#5E5E58", T.tan],
  in_transit: ["#3D3D38", "#E9ECE2"],
  arrived: ["#FFFFFF", T.ink],
  delivered: ["#2F5E14", T.greenBg],
};

export default function AdminDayList({ drivers, customers, helpers, deliveries, hiddenDeliveries = [], onHide, onPostpone, onUnhide, onDelete, onScanner }) {
  const [expandedId, setExpandedId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [showHidden, setShowHidden] = useState(false);
  const rows = [...deliveries].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  const totals = {
    crates: rows.reduce((s, d) => s + (d.crates_assigned || 0), 0),
    delivered: rows.filter((d) => d.status === "delivered").length,
    unclaimed: rows.filter((d) => !d.driver_id).length,
    payment: rows.reduce((s, d) => s + Number(d.payment_collected || 0), 0),
  };

  const driverName = (id) => (drivers.find((d) => d.id === id) || {}).name;
  const customerName = (id) => (customers.find((c) => c.id === id) || {}).name || "…";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, 1fr)",
          gap: 8,
          background: T.ink,
          borderRadius: 12,
          padding: "14px 10px",
        }}
      >
        {[
          ["Stops today", rows.length],
          ["Crates posted", totals.crates],
          ["Delivered", totals.delivered],
          ["Unclaimed", totals.unclaimed],
        ].map(([label, val]) => (
          <div key={label} style={{ textAlign: "center" }}>
            <div style={{ color: T.yolk, fontSize: 20, fontWeight: 900 }}>{val}</div>
            <div style={{ color: "#C9C9C0", fontSize: 10, fontWeight: 700, lineHeight: 1.3 }}>{label}</div>
          </div>
        ))}
      </div>

      {rows.length === 0 && (
        <div style={{ textAlign: "center", color: T.mute, fontSize: 14, padding: 30 }}>
          No deliveries posted yet today.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {rows.map((d) => {
          const helperNames = (d.helper_ids || []).map((id) => (helpers.find((h) => h.id === id) || {}).name).filter(Boolean);
          const [tagColor, tagBg] = STATUS_COLOR[d.status] || STATUS_COLOR.pending;
          const owesMore = d.missing_crates > 0 && !d.missing_crates_resolved;

          const isOpen = expandedId === d.id;
          const isPartial = d.status !== "delivered" && (d.crates_delivered || 0) > 0 && (d.crates_delivered || 0) < d.crates_assigned;
          const sizes = [
            ["Big large", d.big_large_delivered],
            ["Small large", d.small_large_delivered],
            ["Medium", d.medium_delivered],
            ["Pullet", d.pullet_delivered],
          ].filter(([, v]) => v > 0);

          return (
            <button
              key={d.id}
              onClick={() => setExpandedId(isOpen ? null : d.id)}
              style={{
                background: isPartial ? "#FBEAE6" : T.card,
                border: `1.5px solid ${isPartial ? T.red : T.line}`,
                borderRadius: 10,
                padding: "10px 12px",
                textAlign: "left",
                cursor: "pointer",
                fontFamily: "inherit",
                width: "100%",
                display: "block",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: T.ink }}>{customerName(d.customer_id)}</div>
                  <div style={{ fontSize: 12, color: T.mute, marginTop: 1 }}>
                    {driverName(d.driver_id) || <span style={{ color: T.yolkDark, fontWeight: 700 }}>Unclaimed</span>}
                    {helperNames.length > 0 && ` + ${helperNames.join(", ")}`}
                  </div>
                </div>
                {isPartial ? (
                  <Tag color={T.red} bg="#FBEAE6">
                    🔁 Partial: {d.crates_delivered}/{d.crates_assigned}
                  </Tag>
                ) : (
                  <Tag color={tagColor} bg={tagBg}>
                    {STATUS_LABEL[d.status]}
                  </Tag>
                )}
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, fontSize: 12 }}>
                <span style={{ color: T.mute, fontWeight: 600 }}>
                  {fmtQty(d.crates_assigned, d.eggs_assigned)}
                  {d.status === "delivered" && ` · delivered ${d.crates_delivered || 0}`}
                </span>
                <span style={{ fontWeight: 700, color: T.ink }}>
                  {Number(d.price_due) > 0 && money(d.price_due)}
                  {d.status === "delivered" && Number(d.payment_collected) > 0 && (
                    <span style={{ color: Number(d.payment_collected) < Number(d.price_due) ? T.red : T.green }}>
                      {" → "}{money(d.payment_collected)}
                    </span>
                  )}
                </span>
              </div>

              {d.receipt_scan_off && !isOpen && (
                <div style={{ marginTop: 6 }}><Tag color="#FFFFFF" bg={T.ink}>Receipt scanner off</Tag></div>
              )}

              {owesMore && (
                <div style={{ marginTop: 6 }}>
                  <Tag color={T.red} bg="#FBEAE6">
                    ⚠ {d.missing_crates} crate{d.missing_crates !== 1 ? "s" : ""} still owed
                  </Tag>
                </div>
              )}

              {d.status === "delivered" && (
                <div style={{ fontSize: 11, color: T.mute, marginTop: 4 }}>
                  Delivered {fmtTime(d.delivered_at)} · {isOpen ? "▲ Hide details" : "▼ View details"}
                </div>
              )}
              {d.status !== "delivered" && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                  <div style={{ fontSize: 11, color: T.mute, fontWeight: 700 }}>
                    {isOpen ? "▲ Hide details" : "▼ View details"}
                  </div>
                  {/* Admin controls — stop drivers cherry-picking routes */}
                  <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
                    {confirmId === d.id ? (
                      <>
                        <button
                          onClick={() => { onHide && onHide(d.id); setConfirmId(null); }}
                          style={{ fontSize: 11, fontWeight: 700, padding: "4px 8px", borderRadius: 6, border: "none", background: "#FBE7E2", color: T.red, cursor: "pointer", fontFamily: "inherit" }}
                        >🚫 Hide today</button>
                        <button
                          onClick={() => { onPostpone && onPostpone(d.id); setConfirmId(null); }}
                          style={{ fontSize: 11, fontWeight: 700, padding: "4px 8px", borderRadius: 6, border: "none", background: T.tan, color: T.ink, cursor: "pointer", fontFamily: "inherit" }}
                        >📅 Next day</button>
                        {d.status === "pending" && !d.driver_id && (
                          <button
                            onClick={() => {
                              if (window.confirm("Delete this delivery? This cannot be undone.")) {
                                onDelete && onDelete(d.id);
                                setConfirmId(null);
                              }
                            }}
                            style={{ fontSize: 11, fontWeight: 700, padding: "4px 8px", borderRadius: 6, border: "none", background: "#FBE7E2", color: T.red, cursor: "pointer", fontFamily: "inherit" }}
                          >🗑 Delete</button>
                        )}
                        <button
                          onClick={() => setConfirmId(null)}
                          style={{ fontSize: 11, fontWeight: 700, padding: "4px 8px", borderRadius: 6, border: "none", background: "transparent", color: T.mute, cursor: "pointer", fontFamily: "inherit" }}
                        >✕</button>
                      </>
                    ) : (
                      <button
                        onClick={() => setConfirmId(d.id)}
                        style={{ fontSize: 11, fontWeight: 700, padding: "4px 8px", borderRadius: 6, border: `1px solid ${T.line}`, background: "#fff", color: T.mute, cursor: "pointer", fontFamily: "inherit" }}
                      >⋯ Manage</button>
                    )}
                  </div>
                </div>
              )}

              {isOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${T.line}`, cursor: "default" }}
                >
                  {d.status !== "delivered" && onScanner && (
                    <div
                      role="switch"
                      tabIndex={0}
                      aria-checked={!d.receipt_scan_off}
                      aria-label="Receipt scanner"
                      onClick={() => onScanner(d.id, !d.receipt_scan_off)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onScanner(d.id, !d.receipt_scan_off); } }}
                      onKeyUp={(e) => { if (e.key === " ") e.preventDefault(); }}
                      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, minHeight: 60, padding: "10px 14px", marginBottom: 12, borderRadius: 12, cursor: "pointer", background: d.receipt_scan_off ? T.ink : T.tan, color: d.receipt_scan_off ? "#fff" : T.ink }}
                    >
                      <span>
                        <span style={{ display: "block", fontSize: 15, fontWeight: 900 }}>Receipt scanner {d.receipt_scan_off ? "off" : "on"}</span>
                        <span style={{ display: "block", fontSize: 12, fontWeight: 600, marginTop: 2, lineHeight: 1.35, color: d.receipt_scan_off ? "#D9D9D2" : "#5E5E58" }}>
                          {d.receipt_scan_off ? "The driver can carry on after taking photos." : "Driver stuck? Turn it off to let them carry on."}
                        </span>
                      </span>
                      <span aria-hidden="true" style={{ flex: "none", width: 54, height: 32, borderRadius: 16, padding: 3, boxSizing: "border-box", background: d.receipt_scan_off ? "#6E6E68" : T.yolkDark, transition: "background 0.15s ease" }}>
                        <span style={{ display: "block", width: 26, height: 26, borderRadius: 13, background: "#fff", transform: d.receipt_scan_off ? "none" : "translateX(22px)", transition: "transform 0.15s ease" }} />
                      </span>
                    </div>
                  )}

                  {d.crates_assigned > 0 && (
                    <div style={{ fontSize: 12, color: T.mute, marginBottom: 8 }}>
                      Assigned {fmtQty(d.crates_assigned, d.eggs_assigned)}
                    </div>
                  )}

                  {sizes.length > 0 && (
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 11, color: T.mute, fontWeight: 700, marginBottom: 2 }}>SIZE BREAKDOWN</div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{sizes.map(([label, v]) => `${label}: ${v}`).join(" · ")}</div>
                    </div>
                  )}

                  {(Number(d.backorder_crates) > 0 || Number(d.empty_crates_picked_up) > 0 || Number(d.empty_crates_left) > 0) && (
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 11, color: T.mute, fontWeight: 700, marginBottom: 2 }}>CRATE / STOCK EXCHANGE</div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        {Number(d.backorder_crates) > 0 && (
                          <div style={{ color: T.red, fontWeight: 700 }}>{d.backorder_crates} crate{d.backorder_crates !== 1 ? "s" : ""} backordered (short of eggs)</div>
                        )}
                        {Number(d.empty_crates_picked_up) > 0 && <div>Empty crates picked up: {d.empty_crates_picked_up}</div>}
                        {Number(d.empty_crates_left) > 0 && (
                          <div style={{ color: T.red, fontWeight: 700 }}>{d.empty_crates_left} empty crate{d.empty_crates_left !== 1 ? "s" : ""} still left with customer</div>
                        )}
                      </div>
                    </div>
                  )}

                  {(d.missing_crates > 0 || d.missing_eggs > 0) && (
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 11, color: T.mute, fontWeight: 700, marginBottom: 2 }}>MISSING / CRACKED</div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: d.missing_crates_resolved ? T.green : T.red }}>
                        {d.missing_crates || 0} crates missing · {d.missing_eggs || 0} eggs cracked
                        {d.missing_crates_resolved && (
                          <div style={{ fontWeight: 600, marginTop: 2 }}>✓ Collected back {fmtDateTime(d.missing_crates_resolved_at)}</div>
                        )}
                      </div>
                    </div>
                  )}

                  {d.receipt_url && !d.receipt_url.startsWith("pending://") && (
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 11, color: T.mute, fontWeight: 700, marginBottom: 4 }}>RECEIPT</div>
                      <ReceiptPhotos delivery={d} />
                    </div>
                  )}

                  {(((d.photo_urls && d.photo_urls.filter(p => !p.startsWith("pending://")).length > 0)) || d.video_url) && (
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 11, color: T.mute, fontWeight: 700, marginBottom: 4 }}>PHOTOS / VIDEO</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {(d.photo_urls || []).filter(p => !p.startsWith("pending://")).map((p, i) => (
                          <a key={i} href={p} target="_blank" rel="noreferrer">
                            <img src={p} alt={`photo ${i + 1}`} style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 8, border: `1.5px solid ${T.line}` }} />
                          </a>
                        ))}
                        {d.video_url && (
                          <a href={d.video_url} target="_blank" rel="noreferrer" style={{ position: "relative", display: "inline-block" }}>
                            <video src={d.video_url} muted playsInline preload="metadata" style={{ width: 90, height: 54, objectFit: "cover", borderRadius: 8, border: `1.5px solid ${T.line}`, display: "block" }} />
                            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.3)", borderRadius: 8, color: "#fff", fontSize: 20 }}>▶</div>
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  <div>
                    <div style={{ fontSize: 11, color: T.mute, fontWeight: 700, marginBottom: 4 }}>SIGNATURE</div>
                    {d.signature_url && !d.signature_url.startsWith("pending://") ? (
                      <a href={d.signature_url} target="_blank" rel="noreferrer">
                        <img src={d.signature_url} alt="signature" style={{ width: 110, height: 48, objectFit: "contain", background: "#fff", borderRadius: 8, border: `1.5px solid ${T.line}` }} />
                      </a>
                    ) : (
                      <div style={{ fontSize: 12, color: T.mute, fontStyle: "italic" }}>
                        {d.status === "delivered" ? "Customer wasn't available to sign" : "Not delivered yet"}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {rows.length > 0 && (
        <div style={{ background: T.ink, borderRadius: 12, padding: "12px 16px", display: "flex", justifyContent: "space-between" }}>
          <span style={{ color: "#C9C9C0", fontSize: 13, fontWeight: 600 }}>Total collected today</span>
          <span style={{ color: T.yolk, fontSize: 16, fontWeight: 900 }}>{money(totals.payment)}</span>
        </div>
      )}

      {/* Hidden deliveries — admin can review and unhide */}
      {hiddenDeliveries.length > 0 && (
        <div style={{ border: `1.5px dashed ${T.mute}`, borderRadius: 12, overflow: "hidden" }}>
          <button
            onClick={() => setShowHidden((v) => !v)}
            style={{
              width: "100%", textAlign: "left", padding: "12px 14px",
              background: T.tan, border: "none", cursor: "pointer",
              fontFamily: "inherit", fontWeight: 800, fontSize: 14, color: T.mute,
              display: "flex", justifyContent: "space-between", alignItems: "center",
            }}
          >
            <span>🚫 Hidden deliveries ({hiddenDeliveries.length})</span>
            <span style={{ fontSize: 12 }}>{showHidden ? "▲ Collapse" : "▼ Show"}</span>
          </button>

          {showHidden && hiddenDeliveries.map((d) => {
            const c = customers.find((x) => x.id === d.customer_id);
            const drv = drivers.find((x) => x.id === d.driver_id);
            const isPostponed = d.delivery_date && d.delivery_date > new Date().toISOString().slice(0, 10);
            return (
              <div
                key={d.id}
                style={{
                  padding: "10px 14px", borderTop: `1px solid ${T.line}`,
                  display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8,
                  background: "#fff",
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: T.ink }}>{c ? c.name : "…"}</div>
                  <div style={{ fontSize: 12, color: T.mute }}>
                    {drv ? drv.name : "Unclaimed"} · {fmtQty(d.crates_assigned, 0)}
                    {isPostponed && <span style={{ marginLeft: 6, color: T.yolkDark, fontWeight: 700 }}>📅 Moved to {d.delivery_date}</span>}
                  </div>
                </div>
                <button
                  onClick={() => onUnhide && onUnhide(d.id)}
                  style={{
                    fontSize: 12, fontWeight: 700, padding: "6px 10px", borderRadius: 8,
                    border: `1.5px solid ${T.line}`, background: T.greenBg, color: T.green,
                    cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
                  }}
                >
                  ✓ Unhide
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
