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

const gap = (paid, due) => `${naira(Math.abs(paid - due))} ${paid < due ? "short" : "too much"}`;

// Compares what the driver typed and what was read off the photo to the price.
//   typed — number the driver entered
//   reading — { amount, status, source: "mlkit" | "backup" | null }
export function judgeReceipt({ due, typed, reading }) {
  const price = Math.round(Number(due || 0));
  const said = Math.round(Number(typed || 0));
  const read = reading && reading.amount ? Math.round(reading.amount) : null;
  const stop = "Don't offload yet. Call the boss.";

  if (reading && (reading.status === "failed" || reading.status === "pending")) {
    return { ok: false, paid: 0, headline: `This transfer is ${reading.status}, not completed.`, action: stop, detail: `Receipt says the transfer is ${reading.status}. Price is ${naira(price)}.` };
  }
  if (price <= 0) {
    return { ok: true, paid: said, detail: `Receipt for ${naira(said)}. No price was set for this stop.` };
  }
  if (said !== price) {
    return { ok: false, paid: said, headline: `${gap(said, price)}.`, action: stop, detail: `Customer paid ${naira(said)}, price is ${naira(price)} (${gap(said, price)}).` };
  }
  if (read && read !== price) {
    return { ok: false, paid: read, headline: `The photo shows ${naira(read)}. That's ${gap(read, price)}.`, action: stop, detail: `Photo shows ${naira(read)} but driver typed ${naira(said)}. Price is ${naira(price)} (${gap(read, price)}).` };
  }
  return { ok: true, paid: said, detail: read ? `Paid ${naira(said)}, matches the price.` : `Driver typed ${naira(said)}, matches the price. Photo couldn't be read, please look at it.` };
}
