import { useEffect, useState } from "react";
import { T, Btn, withSpinner } from "./ui";
import { isIphone, pushStatus, sendTestPush, watchPush } from "../notifications";

const SAYS = {
  asking: ["Setting up…", "Tap Allow if your iPhone asks."],
  waiting: ["Setting up…", "Waiting for Apple."],
  saving: ["Setting up…", "Saving this phone."],
  on: ["On", "This iPhone gets delivery and wrong-payment alerts, even when the app is closed."],
  off: ["Turned off", "On this iPhone, open Settings, Notifications, COSNG DRIVERS, and turn on Allow Notifications. Then come back here."],
  stuck: ["Not working", "Apple didn't answer. This version was built without the Mac setup step. On the Mac, run: npm run ios"],
  failed: ["Not working", ""],
};

// iPhone only: are the alerts on, and do they really arrive?
export default function PhoneAlerts() {
  const [status, setStatus] = useState(pushStatus);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => { setStatus(pushStatus()); return watchPush(setStatus); }, []);
  if (!isIphone()) return null;

  const [title, text] = SAYS[status.state];
  const good = status.state === "on";
  const bad = status.state === "off" || status.state === "stuck" || status.state === "failed";
  const test = async () => {
    setBusy(true);
    setResult(null);
    try { setResult(await sendTestPush()); }
    catch (e) { setResult({ ok: false, message: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ background: T.card, border: `1.5px solid ${bad ? T.red : T.line}`, borderRadius: 12, padding: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span style={{ fontWeight: 800, fontSize: 15 }}>Notifications on this iPhone</span>
        <span style={{ fontSize: 13, fontWeight: 800, padding: "5px 10px", borderRadius: 999, whiteSpace: "nowrap", background: good ? T.greenBg : bad ? "#FBEAE6" : T.tan, color: good ? "#2F5E14" : bad ? T.red : "#5E5E58" }}>{title}</span>
      </div>
      <div style={{ fontSize: 14, color: "#5E5E58", lineHeight: 1.4, margin: "8px 0 0" }}>{text || status.detail}</div>
      {good && <div style={{ marginTop: 12 }}><Btn full kind="ghost" onClick={test} disabled={busy}>{busy ? withSpinner("Sending…") : "Send a test"}</Btn></div>}
      {result && <div role="status" style={{ marginTop: 10, fontSize: 14, fontWeight: 700, lineHeight: 1.4, color: result.ok ? "#2F5E14" : T.red }}>{result.message}</div>}
    </div>
  );
}
