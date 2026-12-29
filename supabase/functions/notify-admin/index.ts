// Supabase Edge Function — notify-admin
// Triggered by a database webhook on delivery_events INSERT.
// Sends an FCM V1 push notification to every admin device token.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROJECT_ID = "cosng-egg-delivery";

// Map delivery event types → notification copy
const EVENT_COPY: Record<string, [string, string]> = {
  claimed:           ["Stop claimed 🚗",        "A driver just claimed a delivery stop."],
  delivered:         ["Delivery complete ✅",    "A driver just marked a stop as delivered."],
  crates_submitted:  ["Crates submitted 📦",     "A driver sent in their crate count."],
  partial_delivered: ["Partial delivery ⚠️",     "A driver marked a stop partially delivered."],
  missing_crates:    ["Missing crates 🚨",       "A driver reported missing crates at a stop."],
  receipt_mismatch:  ["Wrong payment 🚨",        "A receipt doesn't match the price."],
};

// ── FCM V1 auth: build a signed JWT then exchange for an OAuth2 access token ──

function b64url(data: Uint8Array | string): string {
  const str = typeof data === "string" ? data : String.fromCharCode(...data);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function getAccessToken(): Promise<string> {
  const privateKeyPem = (Deno.env.get("FIREBASE_PRIVATE_KEY") ?? "").replace(/\\n/g, "\n");
  const clientEmail   = Deno.env.get("FIREBASE_CLIENT_EMAIL") ?? "";

  const now = Math.floor(Date.now() / 1000);
  const header  = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    iss:  clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud:  "https://oauth2.googleapis.com/token",
    iat:  now,
    exp:  now + 3600,
  }));
  const signingInput = `${header}.${payload}`;

  // Import the RSA private key
  const keyB64 = privateKeyPem
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const keyBytes = Uint8Array.from(atob(keyB64), c => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const sig = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, new TextEncoder().encode(signingInput))
  );
  const jwt = `${signingInput}.${b64url(sig)}`;

  // Exchange JWT for access token
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });
  const { access_token, error } = await res.json();
  if (error) throw new Error(`OAuth token error: ${error}`);
  return access_token;
}

// ── Send a single FCM V1 message ──────────────────────────────────────────────

async function sendPush(fcmToken: string, title: string, body: string, accessToken: string) {
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          token: fcmToken,
          notification: { title, body },
          android: { priority: "high" },
          apns: {
            headers: { "apns-priority": "10" },
            payload: { aps: { sound: "default", badge: 1 } },
          },
        },
      }),
    },
  );
  const json = await res.json();
  if (!res.ok) console.error("FCM error for token", fcmToken.slice(-8), json);
  return json;
}

// ── Main handler ──────────────────────────────────────────────────────────────

serve(async (req) => {
  try {
    const payload = await req.json();
    // Supabase database webhooks send { type, table, record, old_record }
    const record = payload.record ?? payload;

    const eventType = record.event_type as string;
    // Routine receipt checks don't need to buzz anyone's phone
    if (eventType === "receipt_ok" || eventType === "receipt_override") {
      return new Response("No alert needed", { status: 200 });
    }
    const [title, defaultBody] = EVENT_COPY[eventType] ?? ["Delivery update 📋", "A delivery event occurred."];
    const body = eventType === "receipt_mismatch" && record.detail ? String(record.detail) : defaultBody;

    // Look up all admin device tokens
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: rows, error: dbErr } = await supabase
      .from("device_tokens")
      .select("token")
      .eq("role", "admin");

    if (dbErr) throw new Error(`DB error: ${dbErr.message}`);
    if (!rows || rows.length === 0) {
      return new Response("No admin tokens registered", { status: 200 });
    }

    const accessToken = await getAccessToken();

    // Fan out to all admin devices in parallel
    const results = await Promise.allSettled(
      rows.map(({ token }) => sendPush(token, title, body, accessToken))
    );

    const sent = results.filter(r => r.status === "fulfilled").length;
    console.log(`Sent ${sent}/${rows.length} push notifications for event: ${eventType}`);

    return new Response(JSON.stringify({ sent, total: rows.length }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("notify-admin error:", err);
    return new Response(String(err), { status: 500 });
  }
});
