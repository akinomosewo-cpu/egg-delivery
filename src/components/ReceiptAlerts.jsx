import { useState } from "react";
import { T, Btn, fmtTime } from "./ui";
import ReceiptPhotos, { receiptPhotosOf } from "./ReceiptPhotos";
import { today } from "../supabase";

const KEY = "seenReceiptAlerts";
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };

// Red cards at the top of every admin tab when a receipt doesn't match the price
export default function ReceiptAlerts({ events, deliveries, customers, drivers }) {
  const [seen, setSeen] = useState(load);
  // Only the newest check per delivery counts: once the customer has paid the
  // rest, the old warning goes away by itself.
  const newest = {};
  events.forEach((e) => {
    if (e.event_date !== today() || (e.event_type !== "receipt_mismatch" && e.event_type !== "receipt_ok")) return;
    const cur = newest[e.delivery_id];
    if (!cur || new Date(e.created_at) > new Date(cur.created_at)) newest[e.delivery_id] = e;
  });
  const open = Object.values(newest).filter((e) => e.event_type === "receipt_mismatch" && !seen.includes(e.id));
  if (open.length === 0) return null;

  const dismiss = (id) => {
    const next = [...seen, id].slice(-200);
    setSeen(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 16 }}>
      {open.map((e) => {
        const d = deliveries.find((x) => x.id === e.delivery_id);
        const customer = (customers.find((c) => c.id === e.customer_id) || {}).name || "A customer";
        const driver = (drivers.find((x) => x.id === e.driver_id) || {}).name || "A driver";
        return (
          <div key={e.id} role="alert" style={{ background: "#FBEAE6", border: `1.5px solid ${T.red}`, borderRadius: 16, padding: "14px 16px", display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 200px", minWidth: 0 }}>
              <div style={{ fontWeight: 900, fontSize: 16, color: T.red }}>Wrong payment: {customer}</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: "#7A2A18", marginTop: 4, lineHeight: 1.4 }}>{e.detail}</div>
              <div style={{ fontSize: 13, color: "#7A2A18", marginTop: 4, marginBottom: 10 }}>{driver} · {fmtTime(e.created_at)}</div>
              <Btn small kind="ghost" onClick={() => dismiss(e.id)}>Dismiss</Btn>
            </div>
            {d && (receiptPhotosOf(d).length
              ? <ReceiptPhotos delivery={d} size={72} />
              : <span style={{ fontSize: 13, fontWeight: 700, color: "#7A2A18", maxWidth: 90 }}>Photo still uploading</span>)}
          </div>
        );
      })}
    </div>
  );
}
