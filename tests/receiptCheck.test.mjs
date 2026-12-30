// Run with: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReceiptText, parseReceiptStatus, parseReceiptRef, judgeReceipts } from "../src/receiptCheck.js";

const receipts = [
  ["plain naira", "OPay\nTransaction Receipt\n₦160,000.00\nSuccessful\nRecipient 8031234567\nFee ₦50.00", 160000],
  ["N prefix", "Transfer Successful\nAmount N180,000.00\nAccount 0123456789\nBalance N2,450,300.10", 180000],
  ["NGN on next line", "Transaction Amount\nNGN 96,000.00\nVAT\nNGN 3.75\nSession ID 000013251229101010", 96000],
  ["hash sign", "#54,000.00\nTransfer to COSNG\nDec 29, 2026 10:42:11", 54000],
  ["naira sign read as a digit", "Amount\n8180,000.00\nSuccessful", 180000],
  ["nothing useful", "Hello 0803 123 4567\nRef 112233445566", null],
  ["ungrouped", "Amount: 45000.00\nStatus: Successful", 45000],
];
for (const [name, text, want] of receipts)
  test(`reads: ${name}`, () => assert.equal(parseReceiptText(text), want));

const one = (due, typed, reading = null) => judgeReceipts({ due, receipts: [{ typed, reading }] });
const read = (amount, more = {}) => ({ amount, status: "successful", source: "mlkit", ref: null, ...more });

test("one receipt: short", () => {
  const v = one(180000, "160000");
  assert.equal(v.ok, false);
  assert.equal(`${v.headline} ${v.action}`, "₦20,000 short. Don't offload yet. Call the boss.");
});
test("one receipt: too much", () => assert.equal(one(180000, "190000").headline, "₦10,000 too much."));
test("one receipt: matches", () => assert.equal(one(180000, "180000", read(180000)).ok, true));
test("one receipt: typed the price but photo shows less", () => {
  const v = one(180000, "180000", read(160000));
  assert.equal(v.ok, false); assert.equal(v.paid, 160000);
});
test("one receipt: unreadable photo falls back to typed amount", () => assert.equal(one(180000, "180000", read(null)).ok, true));
test("one receipt: failed transfer", () => assert.equal(one(5000, "5000", read(5000, { status: "failed" })).ok, false));
test("no price set", () => assert.equal(one(0, "5000").ok, true));

test("three receipts that add up", () => {
  const v = judgeReceipts({ due: 180000, receipts: [{ typed: "60000", reading: read(60000) }, { typed: "80000", reading: read(80000) }, { typed: "40000", reading: null }] });
  assert.equal(v.ok, true); assert.equal(v.paid, 180000);
  assert.match(v.detail, /3 receipts \(₦60,000 \+ ₦80,000 \+ ₦40,000\)/); assert.match(v.detail, /Photo 3 couldn't be read/);
});
test("two receipts, still short", () => assert.equal(judgeReceipts({ due: 180000, receipts: [{ typed: "60000" }, { typed: "80000" }] }).headline, "₦40,000 short."));
test("wrong amount typed for one of them", () => {
  const v = judgeReceipts({ due: 180000, receipts: [{ typed: "100000", reading: read(100000) }, { typed: "80000", reading: read(60000) }] });
  assert.equal(v.ok, false); assert.equal(v.paid, 160000);
  assert.equal(v.headline, "Receipt 2 shows ₦60,000, not ₦80,000. The total is ₦20,000 short.");
});
test("amounts typed against the wrong photos still add up", () => assert.equal(judgeReceipts({ due: 180000, receipts: [{ typed: "80000", reading: read(100000) }, { typed: "100000", reading: read(80000) }] }).ok, true));
test("same receipt twice", () => {
  const v = judgeReceipts({ due: 180000, receipts: [{ typed: "90000", reading: read(90000, { ref: "A1234567890123" }) }, { typed: "90000", reading: read(90000, { ref: "A1234567890123" }) }] });
  assert.equal(v.ok, false); assert.equal(v.paid, 90000); assert.match(v.headline, /1 and 2 are the same/);
});
test("two different receipts for the same amount are fine", () => assert.equal(judgeReceipts({ due: 180000, receipts: [{ typed: "90000", reading: read(90000, { ref: "A1234567890123" }) }, { typed: "90000", reading: read(90000, { ref: "B9876543210987" }) }] }).ok, true));
test("one of several still pending", () => assert.equal(judgeReceipts({ due: 10000, receipts: [{ typed: "5000", reading: read(5000) }, { typed: "5000", reading: read(5000, { status: "pending" }) }] }).paid, 5000));
test("reference numbers", () => {
  assert.equal(parseReceiptRef("Session ID 000013261229104200012345\nAcct 0123456789"), "000013261229104200012345");
  assert.equal(parseReceiptRef("Acct 0123456789 Phone +2348031234567"), null);
});
test("naira sign read as an 8", () => {
  assert.equal(one(40000, "40000", read(840000)).ok, true);
  assert.equal(one(40000, "40000", read(140000)).ok, false);
});
test("status words", () => {
  assert.equal(parseReceiptStatus("Transaction Successful"), "successful");
  assert.equal(parseReceiptStatus("Transfer Failed"), "failed");
  assert.equal(parseReceiptStatus("Status: Pending"), "pending");
  assert.equal(parseReceiptStatus("Transaction unsuccessful"), "failed");
  assert.equal(parseReceiptStatus("OPay receipt"), "unknown");
});
