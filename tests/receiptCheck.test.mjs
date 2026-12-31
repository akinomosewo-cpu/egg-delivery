// Run with: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReceiptText, parseReceiptStatus, parseReceiptRefs, judgeReceipts, countVotes, amountsInLine, mergeReadings, judgeWithoutScanner } from "../src/receiptCheck.js";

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
  assert.equal(parseReceiptRefs("Session ID 000013261229104200012345\nAcct 0123456789")[0], "000013261229104200012345");
  assert.equal(parseReceiptRefs("Acct 0123456789 Phone +2348031234567").length, 0);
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

// Text as it really came off photos of customers' receipts (names removed)
const real = [
  ["Fidelity, on a phone", "Transaction  NGN 2,386,400 0d\nINTERTRANSFER\n28 December 2026 at 11:50 am GMT+1\nReference  ONB26122811500800347\nSUCCESSFUL\ncall True Serve on 0700 3233 5489", 2386400],
  ["Moniepoint app", "DEBIT\nN2140,000.00\nTransaction Status\nSuccessful\nCOSNG | 0055848682", 2140000],
  ["Moniepoint paper, faded", "RECEIPT NO  0000007667\nNGN2, 211,85¢. 90\nSUCCESSFUL", 2211850],
  ["OPay paper", "SN  83260306408846\nOPay POS  4.3.3\nNGN 874,350.00\nAPPROVED", 874350],
  ["Moniepoint, cracked screen", "RECEIPT NO  0000007566\nNGN 1, 171,000.00,\nSUCCESSFUL", 1171000],
];
for (const [name, text, want] of real)
  test(`real receipt: ${name}`, () => { assert.equal(parseReceiptText(text), want); assert.equal(parseReceiptStatus(text), "successful"); });
for (const cut of ["NGN2, 211,85", "NGN2, 211.85", "NGN2, 211,8%", "NGN2, 211,BS", "NGN2, 211,", "Noi, 171,000.00", "NG, 171,000.00"])
  test(`cut-off number is not an amount: ${cut}`, () => assert.deepEqual(amountsInLine(cut), []));
test("a POS machine's serial number is not a reference", () => assert.deepEqual(parseReceiptRefs("SN  83260306408846\nSessionID  1000042612291507501"), ["1000042612291507501"]));
test("not approved", () => assert.equal(parseReceiptStatus("Transaction not approved"), "failed"));
const look = (value) => ({ value, marked: true });
test("looks: nearly all agree", () => assert.deepEqual(countVotes([look(5000), look(5000), look(5000), look(6000)]), { amount: 5000, sure: true, seen: [5000] }));
test("looks: split", () => assert.equal(countVotes([look(5000), look(5000), look(6000), null]).sure, false));
test("looks: tie means no answer", () => assert.equal(countVotes([look(5000), look(5000), look(6000), look(6000)]).amount, null));
test("an unsure reading never blocks, but the admins are told", () => {
  const v = one(1171000, "1171000", read(1174000, { sure: false, seen: [1174000] }));
  assert.equal(v.ok, true); assert.match(v.detail, /couldn't be read clearly/);
});
test("front of the number cut off", () => assert.equal(one(2386400, "2386400", read(386400, { sure: true })).ok, true));
test("a missing zero is still caught", () => assert.equal(one(200000, "200000", read(20000, { sure: true })).ok, false));

const r2 = (amount, sure, more = {}) => ({ amount, sure, seen: amount ? [amount] : [], refs: [], status: "unknown", ...more });
test("two photos: one clear one is enough", () => { const m = mergeReadings(r2(null, false), r2(5000, true)); assert.equal(m.amount, 5000); assert.equal(m.sure, true); });
test("two photos: both unsure but the same", () => assert.equal(mergeReadings(r2(5000, false), r2(5000, false)).sure, true));
test("two photos: they disagree, so no false alarm", () => {
  const m = mergeReadings(r2(5000, true), r2(9000, true));
  assert.equal(m.sure, false); assert.equal(one(9000, "9000", m).ok, true);
});
test("two photos: failed on either one counts", () => assert.equal(mergeReadings(r2(5000, true, { status: "successful" }), r2(null, false, { status: "failed" })).status, "failed"));
test("scanner off: right amount", () => assert.equal(judgeWithoutScanner({ due: 5000, receipts: [{ typed: "3000" }, { typed: "2000" }] }).ok, true));
test("scanner off: short is reported", () => { const v = judgeWithoutScanner({ due: 5000, receipts: [{ typed: "3000" }] }); assert.equal(v.ok, false); assert.match(v.detail, /turned off by admin.*₦2,000 short/); });
