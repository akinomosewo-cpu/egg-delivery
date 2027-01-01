import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import { T } from "./ui";

// The names must match the "kind" values in supabase/sql/alert-settings.sql
const GROUPS = [
  ["As it happens", [
    ["receipt_mismatch", "Wrong payment", "A receipt doesn't match the price."],
    ["no_scan", "Payment not scanned", "The scanner was off or couldn't read it, so the app used the amount the driver typed."],
    ["problem", "Missing crates or cracked eggs", "Reported when a delivery is finished."],
    ["claimed", "Delivery claimed", "A driver picked up a delivery."],
    ["unclaimed", "Delivery given back", "A driver dropped a delivery they had claimed."],
    ["route_started", "Driver on the way", "A driver set off to a customer."],
    ["arrived", "Driver arrived", "A driver reached a customer."],
    ["partial_delivered", "Partial delivery", "Only part of an order was dropped off."],
    ["delivered", "Delivery complete", "A driver finished a delivery."],
    ["debt_resolved", "Crates collected", "A driver got crates back from a customer."],
    ["crates_submitted", "Crates submitted", "A driver sent in a crate count."],
  ]],
  ["Reminders, Abuja time", [
    ["not_claimed", "Delivery not claimed", "From 10am, if no driver has picked it up."],
    ["too_long", "Delivery taking too long", "A driver has finished nothing for 3 hours."],
    ["crates_owed", "Crates not returned", "8am list of customers owing for over 7 days."],
    ["day_summary", "End-of-day summary", "7pm: deliveries, money, crates and what's unfinished."],
  ]],
];
const KINDS = GROUPS.flatMap(([, rows]) => rows.map(([kind]) => kind));

function Switch({ label, note, on, onChange, strong }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, width: "100%", minHeight: 56, padding: "9px 0", border: 0, borderTop: `1px solid ${T.line}`, background: "none", color: T.ink, font: "inherit", textAlign: "left", cursor: "pointer" }}
    >
      <span>
        <span style={{ display: "block", fontSize: 14, fontWeight: strong ? 900 : 700 }}>{label}</span>
        {note && <span style={{ display: "block", fontSize: 12, marginTop: 2, lineHeight: 1.35, color: "#5E5E58" }}>{note}</span>}
      </span>
      <span aria-hidden="true" style={{ flex: "none", width: 50, height: 30, borderRadius: 15, padding: 3, boxSizing: "border-box", background: on ? T.yolkDark : "#A3A39C", transition: "background 0.15s ease" }}>
        <span style={{ display: "block", width: 24, height: 24, borderRadius: 12, background: "#fff", transform: on ? "translateX(20px)" : "none", transition: "transform 0.15s ease" }} />
      </span>
    </button>
  );
}

// Which alerts the admin phones get. Saved in the database, so a change made
// here or on the website counts for all of them.
export default function AlertSettings() {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(null); // { kind: true | false }
  const [problem, setProblem] = useState("");
  const latest = useRef({}); // newest tap per alert, so a slow failed save can't undo a later one

  const load = async () => {
    const { data, error } = await supabase.from("alert_settings").select("kind, enabled");
    if (error || !data.length) return setProblem(error && !/alert_settings/.test(error.message || "") ? "Couldn't load your alerts. Check your internet, then close and open this." : "Alert settings aren't set up in Supabase yet.");
    setProblem("");
    setOn(Object.fromEntries(data.map((r) => [r.kind, r.enabled])));
  };
  useEffect(() => { load(); }, []);

  const change = async (kinds, enabled) => {
    const before = on;
    const tap = {};
    kinds.forEach((k) => { latest.current[k] = tap; });
    setProblem("");
    setOn((all) => ({ ...all, ...Object.fromEntries(kinds.map((k) => [k, enabled])) }));
    const { data, error } = await supabase.from("alert_settings").update({ enabled, updated_at: new Date().toISOString() }).in("kind", kinds).select("kind");
    if (!error && data.length === kinds.length) return;
    const undo = kinds.filter((k) => latest.current[k] === tap);
    setOn((all) => ({ ...all, ...Object.fromEntries(undo.map((k) => [k, before[k]])) }));
    setProblem("That didn't save. Check your internet and try again.");
  };

  const known = on ? KINDS.filter((k) => k in on) : [];
  const count = known.filter((k) => on[k]).length;

  return (
    <div style={{ background: T.card, border: `1.5px solid ${T.line}`, borderRadius: 12, padding: "0 16px" }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { setOpen(!open); if (!open && !on) load(); }}
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, width: "100%", minHeight: 60, padding: 0, border: 0, background: "none", color: T.ink, font: "inherit", textAlign: "left", cursor: "pointer" }}
      >
        <span style={{ fontWeight: 800, fontSize: 15 }}>Choose your alerts</span>
        <span style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, fontWeight: 700, color: "#5E5E58", whiteSpace: "nowrap" }}>
          {on && (count === known.length ? "All on" : count ? `${count} of ${known.length} on` : "All off")}
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke={T.ink} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s ease" }}><path d="M2.5 5l4.5 4.5L11.5 5" /></svg>
        </span>
      </button>
      {open && (
        <div style={{ paddingBottom: 10 }}>
          {problem && <div role="alert" style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.4, color: T.red, paddingBottom: 12 }}>{problem}</div>}
          {!on && !problem && <div style={{ fontSize: 14, color: "#5E5E58", paddingBottom: 12 }}>Loading…</div>}
          {on && (
            <>
              <div style={{ fontSize: 13, color: "#5E5E58", lineHeight: 1.4, paddingBottom: 12 }}>These apply to every admin phone.</div>
              <Switch strong label="All alerts" on={count > 0} onChange={(v) => change(known, v)} />
              {GROUPS.map(([title, rows]) => (
                <div key={title}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: "#5E5E58", padding: "18px 0 8px" }}>{title}</div>
                  {rows.filter(([kind]) => kind in on).map(([kind, label, note]) => (
                    <Switch key={kind} label={label} note={note} on={on[kind]} onChange={(v) => change([kind], v)} />
                  ))}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
