// Pure receipt logic — no browser or network code, so it can be tested alone.

export const naira = (n) => `₦${Math.round(Number(n || 0)).toLocaleString("en-NG")}`;

const GOOD = /amount|total|sent|transfer|paid|debit|successful/i;
const BAD = /balance|fee|charge|vat|duty|account|acct|a\/c|ref|session|phone|date|time|\bid\b|\bno\b/i;

// Finds the transferred amount in text read off a receipt photo.
// `due` settles ties: if the expected price is clearly printed, that's the one.
// Returns null when unsure — a wrong guess is worse than no guess.
export function parseReceiptText(text, due = 0) {
  const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const found = [];
  lines.forEach((line, i) => {
    const re = /(₦|NGN|[N#¥=]{1,3})?\s?(\d[\d,. ]*\d)/g;
    let m;
    while ((m = re.exec(line))) {
      let raw = m[2].trim();
      const cents = /[.,]\d{2}$/.test(raw);
      if (cents) raw = raw.slice(0, -3);
      const grouped = /^\d{1,3}([,. ]\d{3})+$/.test(raw);
      const plain = /^\d+$/.test(raw);
      // "₦180,000" is sometimes read as "8180,000" — a naira sign taken for a digit
      const badLead = /^\d{4}([,.]\d{3})+$/.test(raw);
      if (!grouped && !plain && !badLead) continue;
      const digits = raw.replace(/\D/g, "");
      const value = Number(badLead ? digits.slice(1) : digits);
      if (value < 100 || digits.length > 9) continue; // account and phone numbers are 10+ digits
      let score = 0;
      if (m[1]) score += 3;
      if (grouped) score += 2;
      if (badLead) score += 1;
      if (cents) score += 2;
      if (GOOD.test(line) || (i > 0 && lines[i - 1].length < 30 && GOOD.test(lines[i - 1]) && !/\d/.test(lines[i - 1]))) score += 2;
      if (BAD.test(line)) score -= 5;
      if (i > 0 && !/\d/.test(lines[i - 1]) && BAD.test(lines[i - 1])) score -= 4;
      found.push({ value, score });
    }
  });
  const likely = found.filter((f) => f.score >= 3).sort((a, b) => b.score - a.score || b.value - a.value);
  if (!likely.length) return null;
  if (due > 0 && likely.some((f) => f.value === Math.round(due))) return Math.round(due);
  // Two different amounts look equally right → don't guess
  if (likely.length > 1 && likely[1].score === likely[0].score && likely[1].value !== likely[0].value) return null;
  return likely[0].value;
}

// "failed" / "pending" only when the receipt says so and doesn't also say it worked
export function parseReceiptStatus(text) {
  const t = String(text || "");
  if (/success|completed/i.test(t) && !/unsuccessful|not successful/i.test(t)) return "successful";
  if (/\b(failed|reversed|declined|unsuccessful|not successful)\b/i.test(t)) return "failed";
  if (/\b(pending|processing)\b/i.test(t)) return "pending";
  return "unknown";
}

// The long reference / session number on a receipt. Two photos with the same one
// are the same transfer.
export function parseReceiptRef(text) {
  const words = String(text || "").toUpperCase().match(/[A-Z0-9]{14,}/g) || [];
  const good = words.filter((w) => (w.match(/\d/g) || []).length >= 8);
  return good.sort((a, b) => b.length - a.length)[0] || null;
}

const gap = (paid, due) => `${naira(Math.abs(paid - due))} ${paid < due ? "short" : "too much"}`;

export const receiptTotal = (receipts) => receipts.reduce((sum, r) => sum + Math.round(Number(r.typed || 0)), 0);

// Compares what the driver typed and what was read off each photo to the price.
//   receipts: [{ typed, reading: { amount, status, ref, source } | null }]
export function judgeReceipts({ due, receipts }) {
  const price = Math.round(Number(due || 0));
  const said = receiptTotal(receipts);
  const many = receipts.length > 1;
  const stop = "Don't offload yet. Call the boss.";
  const list = many ? ` in ${receipts.length} receipts (${receipts.map((r) => naira(r.typed)).join(" + ")})` : "";
  const name = (i) => (many ? `Receipt ${i + 1}` : "This transfer");

  const bad = receipts.findIndex((r) => r.reading && (r.reading.status === "failed" || r.reading.status === "pending"));
  if (bad >= 0) {
    const status = receipts[bad].reading.status;
    const paid = receiptTotal(receipts.filter((_, i) => i !== bad));
    return { ok: false, paid, headline: `${name(bad)} is ${status}, not completed.`, action: stop, detail: `${many ? `Receipt ${bad + 1} of ${receipts.length}` : "Receipt"} says the transfer is ${status}. Price is ${naira(price)}.` };
  }

  for (let i = 1; i < receipts.length; i++) {
    const ref = receipts[i].reading && receipts[i].reading.ref;
    const j = ref ? receipts.findIndex((r, k) => k < i && r.reading && r.reading.ref === ref) : -1;
    if (j >= 0) {
      const paid = receiptTotal(receipts.filter((_, k) => k !== i));
      return { ok: false, paid, headline: `Receipts ${j + 1} and ${i + 1} are the same transfer.`, action: `Remove one and check again.`, detail: `Same receipt used twice (receipts ${j + 1} and ${i + 1}). Without the copy: ${naira(paid)}. Price is ${naira(price)}.` };
    }
  }

  if (price <= 0) {
    return { ok: true, paid: said, detail: `Paid ${naira(said)}${list}. No price was set for this stop.` };
  }
  if (said !== price) {
    return { ok: false, paid: said, headline: `${gap(said, price)}.`, action: stop, detail: `Customer paid ${naira(said)}${list}, price is ${naira(price)} (${gap(said, price)}).` };
  }

  // The ₦ sign is sometimes read as an 8, turning ₦40,000 into 840,000. If that
  // is the only difference from what the driver typed, it's the same amount.
  const reads = receipts.map((r) => {
    if (!r.reading || !r.reading.amount) return null;
    const read = Math.round(r.reading.amount);
    const typed = Math.round(Number(r.typed));
    return String(read) === `8${typed}` ? typed : read;
  });
  const off = receipts.findIndex((r, i) => reads[i] && reads[i] !== Math.round(Number(r.typed)));
  if (off >= 0) {
    const paid = receipts.reduce((sum, r, i) => sum + (reads[i] || Math.round(Number(r.typed))), 0);
    if (paid !== price) {
      const what = many ? `Receipt ${off + 1} shows ${naira(reads[off])}, not ${naira(receipts[off].typed)}. The total is` : `The photo shows ${naira(reads[off])}. That's`;
      return { ok: false, paid, headline: `${what} ${gap(paid, price)}.`, action: stop, detail: `${many ? `Receipt ${off + 1} of ${receipts.length}` : "Photo"} shows ${naira(reads[off])} but driver typed ${naira(receipts[off].typed)}. Price is ${naira(price)} (${gap(paid, price)}).` };
    }
  }

  const unread = reads.map((r, i) => (r ? null : i + 1)).filter(Boolean);
  if (!unread.length) return { ok: true, paid: said, detail: `Paid ${naira(said)}${list}, matches the price.` };
  const which = many ? `Photo ${unread.join(", ")}` : "Photo";
  return { ok: true, paid: said, detail: `Driver typed ${naira(said)}${list}, matches the price. ${which} couldn't be read, please look at it.` };
}
