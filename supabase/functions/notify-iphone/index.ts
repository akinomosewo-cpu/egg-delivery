// Supabase Edge Function: notify-iphone
// Sends notifications to the admins' iPhones straight through Apple.
// Android phones are not touched here; the "notify" function handles those.
//
// Secrets it needs (Supabase > Edge Functions > Secrets):
//   APNS_KEY      everything inside the AuthKey_XXXXXXXXXX.p8 file
//   APNS_KEY_ID   the 10 characters in that file's name
//   APNS_TEAM_ID  the Apple team ID
//
// Called two ways:
//   { event_id }      by the database, when something happens on a delivery
//   { test_token }    by the "Send a test" button in the app

const BUNDLE_ID = Deno.env.get("APNS_BUNDLE_ID") ?? "com.cosng.eggdelivery";
const TITLES: Record<string, string> = {
  claimed: "Delivery claimed",
  delivered: "Delivery complete",
  partial_delivered: "Partial delivery",
  crates_submitted: "Crates submitted",
  receipt_mismatch: "Wrong payment",
};
const DOING: Record<string, string> = {
  claimed: "claimed the delivery to",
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
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`Database: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : await res.json().catch(() => null);
}
const nameOf = async (table: string, id: string | null) =>
  id ? (await db(`${table}?id=eq.${encodeURIComponent(id)}&select=name`))?.[0]?.name ?? null : null;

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

const sendToAll = async (title: string, body: string, id: string) => {
  const rows = (await db("device_tokens?role=eq.admin&select=token")) ?? [];
  const phones = rows.map((r: { token: string }) => r.token).filter(isAppleToken);
  const results = await Promise.all(phones.map(async (token: string) => {
    try {
      const r = await send(token, title, body, id);
      // The app was deleted from that phone: forget it
      if (r.reason === "Unregistered") await db(`device_tokens?token=eq.${token}`, { method: "DELETE" });
      return r;
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
  }));
  const failed = results.filter((r) => !r.ok).map((r) => r.reason);
  console.log(`"${title}": ${results.length - failed.length} of ${phones.length} iPhones`, failed.length ? failed : "");
  return { iphones: phones.length, sent: results.length - failed.length, failed };
};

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

    // Only the ID is trusted. What happened is looked up in the database.
    const id = String(input.event_id ?? input.record?.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ ok: false, reason: "No event" }, 400);
    const event = (await db(`delivery_events?id=eq.${id}&select=*`))?.[0];
    if (!event || !TITLES[event.event_type]) return reply({ ok: true, skipped: true });
    if (Date.now() - new Date(event.created_at).getTime() > 15 * 60 * 1000) return reply({ ok: true, skipped: "old" });

    const [driver, customer] = await Promise.all([nameOf("drivers", event.driver_id), nameOf("customers", event.customer_id)]);
    const wrong = event.event_type === "receipt_mismatch";
    const title = wrong && customer ? `Wrong payment: ${customer}` : TITLES[event.event_type];
    const body = wrong
      ? event.detail ?? "A receipt doesn't match the price."
      : event.event_type === "crates_submitted"
        ? `${driver ?? "A driver"} ${DOING.crates_submitted}.`
        : `${driver ?? "A driver"} ${DOING[event.event_type]} ${customer ?? "a customer"}.`;
    return reply({ ok: true, ...(await sendToAll(title, body, id)) });
  } catch (e) {
    console.error("notify-iphone:", e);
    return reply({ ok: false, reason: (e as Error).message });
  }
});
