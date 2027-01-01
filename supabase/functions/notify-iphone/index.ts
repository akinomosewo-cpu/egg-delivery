// Supabase Edge Function: notify-iphone
// Sends every admin notification: to iPhones straight through Apple, and to
// Android phones through Firebase. (It started out iPhone only, hence the name.)
// The "notify" function still does the customer texts and the drivers' phones.
//
// Secrets it needs (Supabase > Edge Functions > Secrets):
//   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY  for Android
//   APNS_KEY      everything inside the AuthKey_XXXXXXXXXX.p8 file
//   APNS_KEY_ID   the 10 characters in that file's name
//   APNS_TEAM_ID  the Apple team ID
//
// Called three ways:
//   { event_id }      by the database, when something happens on a delivery
//   { timed: true }   by the database every 15 minutes, to look for what should
//                     have happened and didn't
//   { test_token }    by the "Send a test" button in the app
//
// Which alerts are on is set in the app: Admin > Manage > Choose your alerts.

const BUNDLE_ID = Deno.env.get("APNS_BUNDLE_ID") ?? "com.cosng.eggdelivery";
const TITLES: Record<string, string> = {
  claimed: "Delivery claimed",
  unclaimed: "Delivery given back",
  route_started: "Driver on the way",
  arrived: "Driver arrived",
  debt_resolved: "Crates collected",
  problem: "Crates missing or eggs cracked",
  delivered: "Delivery complete",
  partial_delivered: "Partial delivery",
  crates_submitted: "Crates submitted",
  receipt_mismatch: "Wrong payment",
  no_scan: "Payment not scanned",
};
const DOING: Record<string, string> = {
  claimed: "claimed the delivery to",
  unclaimed: "gave back the delivery to",
  route_started: "is heading to",
  arrived: "arrived at",
  debt_resolved: "collected crates from",
  delivered: "delivered to",
  partial_delivered: "delivered part of the order to",
  crates_submitted: "sent in a crate count",
};
const isAppleToken = (t: string) => /^[0-9a-f]{64,200}$/i.test(t);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ---- Database ----
async function db(path: string, init: RequestInit = {}) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init.headers },
  });
  if (!res.ok) throw new Error(`Database: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : await res.json().catch(() => null);
}
const nameOf = async (table: string, id: string | null) =>
  id ? (await db(`${table}?id=eq.${encodeURIComponent(id)}&select=name`))?.[0]?.name ?? null : null;

// If the switches can't be read, the alert is sent: better one too many than a
// wrong payment nobody hears about
const switchedOff = async (): Promise<Set<string>> => {
  try {
    return new Set((await db("alert_settings?enabled=is.false&select=kind") ?? []).map((r: { kind: string }) => r.kind));
  } catch (e) {
    console.error("Could not read the alert settings:", e);
    return new Set();
  }
};

// ---- Signing in to Apple ----
const b64url = (data: Uint8Array | string) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
};

let pass: { value: string; made: number } | null = null; // Apple wants the same one reused for a while
async function applePass(): Promise<string> {
  if (pass && Date.now() - pass.made < 40 * 60 * 1000) return pass.value;
  const read = (name: string) => (Deno.env.get(name) ?? "").trim();
  const missing = ["APNS_KEY", "APNS_KEY_ID", "APNS_TEAM_ID"].filter((n) => !read(n));
  if (missing.length) throw new Error(`Missing in Supabase secrets: ${missing.join(", ")}`);
  let key: CryptoKey;
  try {
    // Works however it was pasted: with or without line breaks and BEGIN/END lines
    const body = read("APNS_KEY").replace(/\\n/g, "").replace(/-----[A-Z ]+-----/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
    key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(body), (c) => c.charCodeAt(0)), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  } catch {
    throw new Error("APNS_KEY isn't a valid Apple key. Paste everything inside the .p8 file.");
  }
  const text = `${b64url(JSON.stringify({ alg: "ES256", kid: read("APNS_KEY_ID") }))}.${b64url(JSON.stringify({ iss: read("APNS_TEAM_ID"), iat: Math.floor(Date.now() / 1000) }))}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(text)));
  pass = { value: `${text}.${b64url(signature)}`, made: Date.now() };
  return pass.value;
}

// ---- Sending ----
async function send(token: string, title: string, body: string, id: string): Promise<{ ok: boolean; reason?: string }> {
  const auth = await applePass();
  const post = async (host: string) => {
    const res = await fetch(`https://${host}/3/device/${token}`, {
      method: "POST",
      headers: {
        authorization: `bearer ${auth}`,
        "apns-topic": BUNDLE_ID,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 6 * 3600), // phone off? keep trying for 6 hours
        "apns-collapse-id": id,
      },
      body: JSON.stringify({ aps: { alert: { title, body }, sound: "default", "thread-id": "deliveries" } }),
    });
    if (res.ok) { await res.body?.cancel(); return { ok: true }; }
    const reason = (await res.json().catch(() => ({})))?.reason ?? `HTTP ${res.status}`;
    return { ok: false, reason };
  };
  // TestFlight and App Store apps use Apple's main server. An app run straight
  // from Xcode uses the test server.
  const main = await post("api.push.apple.com");
  if (main.ok || main.reason !== "BadDeviceToken") return main;
  const test = await post("api.sandbox.push.apple.com");
  return test.ok ? test : { ok: false, reason: test.reason === "BadEnvironmentKeyInToken" ? "XcodeBuild" : main.reason };
}

// ---- Android, through Firebase ----
let google: { value: string; made: number } | null = null;
async function googlePass(): Promise<string> {
  if (google && Date.now() - google.made < 50 * 60 * 1000) return google.value;
  const email = Deno.env.get("FIREBASE_CLIENT_EMAIL");
  const pem = Deno.env.get("FIREBASE_PRIVATE_KEY");
  if (!email || !pem) throw new Error("Missing in Supabase secrets: FIREBASE_CLIENT_EMAIL or FIREBASE_PRIVATE_KEY");
  const der = Uint8Array.from(atob(pem.replace(/\\n/g, "").replace(/-----[^-]+-----/g, "").replace(/[^A-Za-z0-9+/=]/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const text = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }))}`;
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(text)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${text}.${b64url(signature)}`,
  });
  const answer = await res.json().catch(() => ({}));
  if (!answer.access_token) throw new Error(`Google refused the Firebase key: ${answer.error_description ?? answer.error ?? res.status}`);
  google = { value: answer.access_token, made: Date.now() };
  return google.value;
}

async function sendAndroid(token: string, title: string, body: string): Promise<{ ok: boolean; reason?: string }> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${Deno.env.get("FIREBASE_PROJECT_ID")}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await googlePass()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { token, notification: { title, body }, android: { priority: "HIGH", ttl: "21600s", notification: { sound: "default" } } } }),
  });
  if (res.ok) { await res.body?.cancel(); return { ok: true }; }
  const error = (await res.json().catch(() => ({})))?.error;
  const code = error?.details?.find((d: { errorCode?: string }) => d.errorCode)?.errorCode;
  return { ok: false, reason: code === "UNREGISTERED" ? "Unregistered" : code ?? error?.status ?? `HTTP ${res.status}` };
}

const sendToAll = async (title: string, body: string, id: string) => {
  const rows = (await db("device_tokens?role=eq.admin&select=token")) ?? [];
  const phones: string[] = rows.map((r: { token: string }) => r.token);
  const results = await Promise.all(phones.map(async (token: string) => {
    try {
      const r = await (isAppleToken(token) ? send : sendAndroid)(token, title, body, id);
      // The app was deleted from that phone: forget it
      if (r.reason === "Unregistered") await db(`device_tokens?token=eq.${encodeURIComponent(token)}`, { method: "DELETE" });
      return r;
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
  }));
  const failed = results.filter((r) => !r.ok).map((r) => r.reason);
  console.log(`"${title}": ${results.length - failed.length} of ${phones.length} phones`, failed.length ? failed : "");
  return { phones: phones.length, sent: results.length - failed.length, failed };
};

// ---- Timed alerts ----
const NOT_CLAIMED_HOUR = 10; // Abuja time
const TOO_LONG_HOURS = 3;
const CRATES_HOUR = 8;
const CRATES_DAYS = 7;
const SUMMARY_HOUR = 19;
const HOUR = 3600 * 1000;

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-US")}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (names: string[], most = 5) => {
  const shown = names.slice(0, most);
  const rest = names.length - shown.length;
  if (rest) return `${shown.join(", ")} and ${rest} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0] ?? "";
};

// Marks alerts as sent and gives back only the ones that weren't already
async function claimKeys(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const added = await db("alerts_sent?on_conflict=key", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify(keys.map((key) => ({ key }))),
  });
  return new Set((added ?? []).map((r: Row) => r.key));
}

async function timedAlerts() {
  const now = Date.now();
  const abuja = new Date(now + HOUR); // Abuja is always one hour ahead of UTC
  const hour = abuja.getUTCHours();
  const date = abuja.toISOString().slice(0, 10);
  const off = await switchedOff();
  const sent: Row = {};

  const [stops, customers, drivers] = await Promise.all([
    db(`deliveries?delivery_date=eq.${date}&hidden_until=is.null&select=*&order=created_at`),
    db("customers?select=id,name"),
    db("drivers?select=id,name"),
  ]);
  const customer = (id: string) => customers.find((c: Row) => c.id === id)?.name ?? "a customer";
  const driver = (id: string) => drivers.find((d: Row) => d.id === id)?.name ?? "A driver";

  // keys are only kept if the alert really reached a phone, so a bad moment at
  // Apple or a missing key means it's tried again 15 minutes later
  const alert = async (kind: string, keys: string[], write: (fresh: Set<string>) => [string, string]) => {
    if (off.has(kind) || !keys.length) return;
    const fresh = await claimKeys(keys);
    if (!fresh.size) return;
    let result = { sent: 0 };
    try {
      const [title, body] = write(fresh);
      result = await sendToAll(title, body, crypto.randomUUID());
    } finally {
      if (!result.sent) {
        await db(`alerts_sent?key=in.(${[...fresh].map((k) => encodeURIComponent(`"${k}"`)).join(",")})`, { method: "DELETE" });
      }
    }
    if (result.sent) sent[kind] = (sent[kind] ?? 0) + fresh.size;
  };

  const jobs: [string, () => Promise<void>][] = [
    ["not_claimed", async () => {
      if (hour < NOT_CLAIMED_HOUR || hour >= SUMMARY_HOUR) return;
      // One added late in the day gets an hour before anyone is bothered
      const waiting = stops.filter((d: Row) => !d.driver_id && d.status !== "delivered" && now - new Date(d.created_at).getTime() > HOUR);
      const key = (d: Row) => `not_claimed:${date}:${d.id}`;
      await alert("not_claimed", waiting.map(key), (fresh) => {
        const these = waiting.filter((d: Row) => fresh.has(key(d)));
        return [`${count(these.length, "delivery", "deliveries")} not claimed`, `No driver has picked up ${list(these.map((d: Row) => customer(d.customer_id)))} yet.`];
      });
    }],
    ["too_long", async () => {
      const open = stops.filter((d: Row) => d.driver_id && d.claimed_at && d.status !== "delivered");
      if (!open.length || off.has("too_long")) return;
      // The clock starts over whenever the driver gets something done, so a
      // driver who claims six stops at once isn't "late" on the sixth
      const events = await db(`delivery_events?event_date=eq.${date}&event_type=not.in.(claimed,unclaimed)&select=driver_id,created_at`) ?? [];
      for (const id of new Set<string>(open.map((d: Row) => d.driver_id))) {
        const last = Math.max(0, ...events.filter((e: Row) => e.driver_id === id).map((e: Row) => new Date(e.created_at).getTime()));
        const late = open.filter((d: Row) => d.driver_id === id && now - Math.max(last, new Date(d.claimed_at).getTime()) > TOO_LONG_HOURS * HOUR);
        const key = (d: Row) => `too_long:${d.id}:${d.claimed_at}`;
        await alert("too_long", late.map(key), (fresh) => [
          `${driver(id)} is taking long`,
          `Nothing finished in ${TOO_LONG_HOURS} hours. Still out: ${list(late.filter((d: Row) => fresh.has(key(d))).map((d: Row) => customer(d.customer_id)))}.`,
        ]);
      }
    }],
    ["crates_owed", async () => {
      if (hour < CRATES_HOUR || hour >= 12) return;
      const old = new Date(abuja.getTime() - CRATES_DAYS * 24 * HOUR).toISOString().slice(0, 10);
      const owed = (await cratesOwed()).filter((o) => o.since <= old);
      if (!owed.length) return;
      const totals = new Map<string, number>();
      for (const o of owed) totals.set(o.customer_id, (totals.get(o.customer_id) ?? 0) + o.crates);
      const most = [...totals].sort((a, b) => b[1] - a[1]);
      await alert("crates_owed", [`crates_owed:${date}`], () => [
        `${count(most.reduce((s, [, n]) => s + n, 0), "crate")} not returned`,
        `Owed for over ${CRATES_DAYS} days: ${list(most.map(([id, n]) => `${customer(id)} (${n})`), 8)}.`,
      ]);
    }],
    ["day_summary", async () => {
      if (hour < SUMMARY_HOUR || !stops.length || off.has("day_summary")) return;
      const done = stops.filter((d: Row) => d.status === "delivered");
      const left = stops.filter((d: Row) => d.status !== "delivered");
      const money = stops.reduce((s: number, d: Row) => s + Number(d.payment_collected || 0), 0);
      const crates = (await cratesOwed()).reduce((s, o) => s + o.crates, 0);
      await alert("day_summary", [`day_summary:${date}`], () => [
        `Today: ${done.length} of ${stops.length} delivered`,
        `${naira(money)} collected. ${count(crates, "crate")} owed in total. ${left.length ? `Not finished: ${list(left.map((d: Row) => customer(d.customer_id)))}.` : "Everything is finished."}`,
      ]);
    }],
  ];
  // One alert failing must not stop the others
  for (const [kind, run] of jobs) {
    try { await run(); } catch (e) { console.error(`Timed alert ${kind}:`, e); sent[`${kind}_error`] = (e as Error).message; }
  }
  return sent;
}

// Counted the way the app's Missing crates screen does it: every unpaid debt,
// plus the empties left at each customer's most recent stop that has any
async function cratesOwed(): Promise<{ customer_id: string; crates: number; since: string }[]> {
  const [missing, empties] = await Promise.all([
    db("deliveries?missing_crates=gt.0&missing_crates_resolved=is.false&select=customer_id,missing_crates,delivery_date"),
    db("deliveries?empty_crates_left=gt.0&select=customer_id,empty_crates_left,delivery_date&order=delivery_date.desc"),
  ]);
  const seen = new Set<string>();
  return [
    ...missing.map((d: Row) => ({ customer_id: d.customer_id, crates: Number(d.missing_crates), since: d.delivery_date })),
    ...empties.filter((d: Row) => !seen.has(d.customer_id) && seen.add(d.customer_id)).map((d: Row) => ({ customer_id: d.customer_id, crates: Number(d.empty_crates_left), since: d.delivery_date })),
  ];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const input = await req.json();

    if (input.test_token) {
      const token = String(input.test_token);
      if (!isAppleToken(token)) return reply({ ok: false, reason: "NotAppleToken" });
      const known = await db(`device_tokens?token=eq.${token}&select=token`);
      if (!known?.length) return reply({ ok: false, reason: "NotSaved" });
      return reply(await send(token, "Notifications are working", "You'll get delivery and payment alerts here.", crypto.randomUUID()));
    }

    if (input.timed) return reply({ ok: true, sent: await timedAlerts() });

    // Only the ID is trusted. What happened is looked up in the database.
    const id = String(input.event_id ?? input.record?.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ ok: false, reason: "No event" }, 400);
    const event = (await db(`delivery_events?id=eq.${id}&select=*`))?.[0];
    if (!event) return reply({ ok: true, skipped: true });
    const kinds: string[] = [event.event_type];
    // A payment that passed on the driver's word alone
    if (event.event_type === "receipt_ok") kinds[0] = /Scanner turned off|couldn't be read/.test(event.detail ?? "") ? "no_scan" : "";
    if (event.event_type === "empty_crates_collected") kinds[0] = "debt_resolved";
    let lost = "";
    if (event.event_type === "delivered" && event.delivery_id) {
      const stop = (await db(`deliveries?id=eq.${event.delivery_id}&select=missing_crates,missing_eggs`))?.[0];
      const crates = Number(stop?.missing_crates || 0), eggs = Number(stop?.missing_eggs || 0);
      lost = [crates > 0 && `${count(crates, "crate")} missing`, eggs > 0 && `${count(eggs, "egg")} cracked`].filter(Boolean).join(", ");
      if (lost) kinds.push("problem");
    }
    const known = kinds.filter((k) => TITLES[k]);
    if (!known.length) return reply({ ok: true, skipped: true });
    if (Date.now() - new Date(event.created_at).getTime() > 15 * 60 * 1000) return reply({ ok: true, skipped: "old" });
    const off = await switchedOff();
    const wanted = known.filter((k) => !off.has(k));
    if (!wanted.length) return reply({ ok: true, skipped: "turned off" });

    const [driver, customer] = await Promise.all([nameOf("drivers", event.driver_id), nameOf("customers", event.customer_id)]);
    const results = [];
    for (const kind of wanted) {
      const payment = kind === "receipt_mismatch" || kind === "no_scan";
      const title = payment && customer ? `${TITLES[kind]}: ${customer}` : TITLES[kind];
      const body = payment
        ? event.detail ?? "A receipt doesn't match the price."
        : kind === "problem"
          ? `${customer ?? "A customer"}: ${lost}. Driver: ${driver ?? "unknown"}.`
          : kind === "crates_submitted"
            ? `${driver ?? "A driver"} ${DOING.crates_submitted}.`
            : `${driver ?? "A driver"} ${DOING[kind]} ${customer ?? "a customer"}.`;
      results.push({ kind, ...(await sendToAll(title, body, kind === "problem" ? `${id}-problem` : id)) });
    }
    return reply({ ok: true, results });
  } catch (e) {
    console.error("notify-iphone:", e);
    return reply({ ok: false, reason: (e as Error).message });
  }
});
