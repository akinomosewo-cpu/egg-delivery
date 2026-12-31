// Pure receipt logic — no browser or network code, so it can be tested alone.

export const naira = (n) => `₦${Math.round(Number(n || 0)).toLocaleString("en-NG")}`;

const GOOD = /amount|total|sent|transfer|paid|debit|successful/i;
const BAD = /balance|fee|charge|vat|duty|account|acct|a\/c|ref|session|phone|date|time|\bid\b|\bno\b/i;

// Every number in one line of text that could be an amount of money, scored by
// how much it looks like the amount transferred. `above` is the line before it.
export function amountsInLine(line, above = "") {
  // Faded or slashed zeros come out as ¢, O or Ø, and a leading 2 as Z
  const text = line
    .replace(/(NGN|₦)\s?Z(?=[,.\d])/gi, "$12")
    .replace(/(\d)[%*'"]?[¢OoØQ](?=[\s.,¢OoØQ\d]|$)/g, "$10")
    .replace(/(\d)[¢OoØQ](?=[\s.,\d]|$)/g, "$10");
  const found = [];
  const re = /(₦|NGN|[N#¥=]{1,3})?\s?(\d[\d,. ]*\d)/g;
  let m;
  while ((m = re.exec(text))) {
    // Something unreadable, then a comma: the front of the number is missing
    if (/[,.]\s?$/.test(text.slice(0, m.index + (m[1] || "").length))) continue;
    // "2,211,8%" — more of the number follows, but it couldn't be read
    const after = text.slice(m.index + m[0].length);
    if (/^\s?,/.test(after) && (/^\s?,\s?\S/.test(after) || !/\.\d{2}$/.test(m[2]))) continue;
    let raw = m[2].trim().replace(/([,.]) /g, "$1");
    // "2,211,85" is an amount with its last digit missing, not 2,211 and 85 kobo
    if (/,\d{3},\d{1,2}$|^\d{1,3},\d{1,2}$/.test(raw)) continue;
    // Payments are whole naira, so "2,211.85" is 2,211,850 with a digit missing.
    // (.90 and .05 are kept: that's how a faded .00 comes out.)
    if (/\d{3}\.[1-9]{2}$/.test(raw)) continue;
    let cents = /[.,]\d{2}$/.test(raw);
    if (cents) raw = raw.slice(0, -3);
    // "2,386,400 0d" — the kobo came out broken
    const broken = !cents && raw.match(/^(\d{1,4}(?:[,. ]\d{3})+)[. ]0\d?$/);
    if (broken) { raw = broken[1]; cents = true; }
    const grouped = /^\d{1,3}([,. ]\d{3})+$/.test(raw);
    const plain = /^\d+$/.test(raw);
    // "2140,000": either a comma was missed, or "₦180,000" was read as "8180,000"
    const badLead = /^\d{4}([,.]\d{3})+$/.test(raw);
    if (!grouped && !plain && !badLead) continue;
    const digits = raw.replace(/\D/g, "");
    const signAsEight = badLead && !m[1] && digits[0] === "8";
    const value = Number(signAsEight ? digits.slice(1) : digits);
    if (value < 100 || digits.length > 8) continue; // account and phone numbers are longer
    let score = 0;
    if (m[1]) score += 3;
    if (grouped) score += 2;
    if (badLead) score += 1;
    if (cents) score += 2;
    if (GOOD.test(line) || (above.length < 30 && GOOD.test(above) && !/\d/.test(above))) score += 2;
    if (BAD.test(line)) score -= 5;
    if (above && !/\d/.test(above) && BAD.test(above)) score -= 4;
    found.push({ value, score, marked: !!m[1] });
  }
  return found;
}

const cleanLines = (text) => String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);

// Finds the transferred amount in text read off a receipt photo.
// `due` settles ties: if the expected price is clearly printed, that's the one.
// Returns null when unsure — a wrong guess is worse than no guess.
export function parseReceiptText(text, due = 0) {
  const lines = cleanLines(text);
  const found = lines.flatMap((line, i) => amountsInLine(line, lines[i - 1]));
  const likely = found.filter((f) => f.score >= 3).sort((a, b) => b.score - a.score || b.value - a.value);
  if (!likely.length) return null;
  if (due > 0 && likely.some((f) => f.value === Math.round(due))) return Math.round(due);
  // Two different amounts look equally right → don't guess
  if (likely.length > 1 && likely[1].score === likely[0].score && likely[1].value !== likely[0].value) return null;
  return likely[0].value;
}

// The app looks at the amount several times (each look: { value, marked }, where
// marked means the ₦ or NGN in front was seen, so the front isn't cut off). This turns those looks into one
// answer. `sure` only when nearly all of them agree; `seen` is every amount
// that came up more than once.
export function countVotes(all) {
  const looks = all.filter((l) => l && l.value);
  const votes = new Map();
  looks.forEach(({ value }) => votes.set(value, (votes.get(value) || 0) + 1));
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[0][1] < 2 || (ranked[1] && ranked[1][1] === ranked[0][1])) return { amount: null, sure: false, seen: ranked.filter((r) => r[1] > 1).map((r) => r[0]) };
  return { amount: ranked[0][0], sure: ranked[0][1] / looks.length >= 0.75 && ranked[0][1] >= all.length / 3 && looks.filter((l) => l.marked && l.value === ranked[0][0]).length >= 2, seen: ranked.filter((r) => r[1] > 1).map((r) => r[0]) };
}

// "failed" / "pending" only when the receipt says so and doesn't also say it worked
export function parseReceiptStatus(text) {
  const t = String(text || "");
  if (/\b(unsucc\w*|not (successful|approved|completed))/i.test(t)) return "failed";
  if (/succes|completed|\bapprove/i.test(t)) return "successful";
  if (/\b(failed|reversed|declined)\b/i.test(t)) return "failed";
  if (/\b(pending|processing)\b/i.test(t)) return "pending";
  return "unknown";
}

// The long reference / session numbers on a receipt. Two photos sharing one are
// the same transfer. 16 or more, because a POS machine's own serial number is 14
// and is the same on every receipt it prints.
export function parseReceiptRefs(text) {
  const words = String(text || "").toUpperCase().match(/[A-Z0-9]{16,}/g) || [];
  return [...new Set(words.filter((w) => (w.match(/\d/g) || []).length >= 10))];
}

const refsOf = (r) => (r.reading && (r.reading.refs || (r.reading.ref ? [r.reading.ref] : []))) || [];

// Two photos of the same receipt, each read on its own → one answer
export function mergeReadings(a, b) {
  if (!a || !b) return a || b || null;
  const status = [a, b].map((r) => r.status).find((x) => x === "failed" || x === "pending") || (a.status === "successful" ? a.status : b.status);
  const refs = [...new Set([...(a.refs || []), ...(b.refs || [])])];
  const seen = [...new Set([...(a.seen || []), ...(b.seen || []), a.amount, b.amount].filter(Boolean))];
  const both = { ...a, status, refs, seen };
  if (a.amount && a.amount === b.amount) return { ...both, sure: true };
  if (a.sure && b.sure) return { ...both, sure: false }; // they disagree: trust neither
  if (b.sure) return { ...both, amount: b.amount, sure: true };
  if (a.sure) return both;
  return { ...both, amount: a.amount || b.amount, sure: false };
}

const gap = (paid, due) => `${naira(Math.abs(paid - due))} ${paid < due ? "short" : "too much"}`;

export const receiptTotal = (receipts) => receipts.reduce((sum, r) => sum + Math.round(Number(r.typed || 0)), 0);

// An admin turned the scanner off for this stop. Nothing blocks the driver, but
// the admins still hear about it if the amount typed doesn't match the price.
export function judgeWithoutScanner({ due, receipts }) {
  const price = Math.round(Number(due || 0));
  const paid = receiptTotal(receipts);
  const ok = price <= 0 || paid === price;
  return { ok, paid, detail: `Scanner turned off by admin. Driver typed ${naira(paid)}. ${price <= 0 ? "No price was set for this stop." : ok ? "Matches the price." : `Price is ${naira(price)} (${gap(paid, price)}).`}` };
}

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
    const refs = refsOf(receipts[i]);
    const j = receipts.findIndex((r, k) => k < i && refsOf(r).some((ref) => refs.includes(ref)));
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
    if (String(read) === `8${typed}`) return typed;
    // The front of the number is cut off or hidden by glare: 386,400 for 2,386,400
    if (read < typed && String(typed).endsWith(String(read))) return null;
    // Not sure what it says: don't stop a delivery over a guess, but tell the admins
    if (r.reading.sure === false) return (r.reading.seen || []).includes(typed) ? typed : null;
    return read;
  });
  const off = receipts.findIndex((r, i) => reads[i] && reads[i] !== Math.round(Number(r.typed)));
  if (off >= 0) {
    const paid = receipts.reduce((sum, r, i) => sum + (reads[i] || Math.round(Number(r.typed))), 0);
    if (paid !== price) {
      const what = many ? `Receipt ${off + 1} shows ${naira(reads[off])}, not ${naira(receipts[off].typed)}. The total is` : `The photo shows ${naira(reads[off])}. That's`;
      return { ok: false, paid, headline: `${what} ${gap(paid, price)}.`, action: stop, detail: `${many ? `Receipt ${off + 1} of ${receipts.length}` : "Photo"} shows ${naira(reads[off])} but driver typed ${naira(receipts[off].typed)}. Price is ${naira(price)} (${gap(paid, price)}).` };
    }
  }

  const unread = reads.map((r, i) => (r && receipts[i].reading.sure !== false ? null : i + 1)).filter(Boolean);
  if (!unread.length) return { ok: true, paid: said, detail: `Paid ${naira(said)}${list}, matches the price.` };
  const which = many ? `Photo ${unread.join(", ")}` : "Photo";
  return { ok: true, paid: said, detail: `Driver typed ${naira(said)}${list}, matches the price. ${which} couldn't be read clearly, please look at it.` };
}
