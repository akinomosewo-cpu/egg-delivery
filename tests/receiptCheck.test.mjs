// Run with: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReceiptText, parseReceiptStatus, judgeReceipt } from "../src/receiptCheck.js";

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

test("short payment", () => {
  const v = judgeReceipt({ due: 180000, typed: "160000", reading: null });
  assert.equal(v.ok, false);
  assert.equal(`${v.headline} ${v.action}`, "₦20,000 short. Don't offload yet. Call the boss.");
});
test("too much", () => assert.equal(judgeReceipt({ due: 180000, typed: "190000" }).headline, "₦10,000 too much."));
test("exact, photo agrees", () => assert.equal(judgeReceipt({ due: 180000, typed: "180000", reading: { amount: 180000, source: "mlkit" } }).ok, true));
test("driver types the price but photo shows less", () => {
  const v = judgeReceipt({ due: 180000, typed: "180000", reading: { amount: 160000, source: "backup" } });
  assert.equal(v.ok, false); assert.equal(v.paid, 160000);
});
test("unreadable photo falls back to typed amount", () => assert.equal(judgeReceipt({ due: 180000, typed: "180000", reading: { amount: null } }).ok, true));
test("failed transfer", () => assert.equal(judgeReceipt({ due: 5000, typed: "5000", reading: { amount: 5000, source: "mlkit", status: "failed" } }).ok, false));
test("no price set", () => assert.equal(judgeReceipt({ due: 0, typed: "5000" }).ok, true));
test("status words", () => {
  assert.equal(parseReceiptStatus("Transaction Successful"), "successful");
  assert.equal(parseReceiptStatus("Transfer Failed"), "failed");
  assert.equal(parseReceiptStatus("Status: Pending"), "pending");
  assert.equal(parseReceiptStatus("Transaction unsuccessful"), "failed");
  assert.equal(parseReceiptStatus("OPay receipt"), "unknown");
});
