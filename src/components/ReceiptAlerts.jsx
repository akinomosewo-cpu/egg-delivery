import { useState } from "react";
import { T, Btn, fmtTime } from "./ui";
import { today } from "../supabase";

const KEY = "seenReceiptAlerts";
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };

// Red cards at the top of every admin tab when a receipt doesn't match the price
export default function ReceiptAlerts({ events, deliveries, customers, drivers }) {
  const [seen, setSeen] = useState(load);
  const open = events.filter((e) => e.event_type === "receipt_mismatch" && e.event_date === today() && !seen.includes(e.id));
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
          <div key={e.id} role="alert" style={{ background: "#FBEAE6", border: `1.5px solid ${T.red}`, borderRadius: 16, padding: "14px 16px", display: "flex", gap: 12, alignItems: "flex-start" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 900, fontSize: 16, color: T.red }}>Wrong payment: {customer}</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: "#7A2A18", marginTop: 4, lineHeight: 1.4 }}>{e.detail}</div>
              <div style={{ fontSize: 13, color: "#7A2A18", marginTop: 4, marginBottom: 10 }}>{driver} · {fmtTime(e.created_at)}</div>
              <Btn small kind="ghost" onClick={() => dismiss(e.id)}>Dismiss</Btn>
            </div>
            {d && d.receipt_url && (
              <a href={d.receipt_url} target="_blank" rel="noreferrer">
                <img src={d.receipt_url} alt="Receipt" style={{ width: 72, height: 96, objectFit: "cover", borderRadius: 12, border: `1.5px solid ${T.line}`, display: "block" }} />
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
}
