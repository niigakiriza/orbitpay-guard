import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePayment, toStroops, stroopsToXlm, validatePolicy } from "../src/policy.js";

const RECIPIENT = "G" + "A".repeat(55);
const STRANGER = "G" + "B".repeat(55);
const policy = { perPaymentCapXlm: "25", dailyCapXlm: "100", allowlist: [RECIPIENT] };
const now = new Date("2026-12-29T02:00:00Z");
const future = "2026-12-29T03:00:00Z";
const req = (over = {}) => ({ amount: "10", recipient: RECIPIENT, purpose: "API credits", expiresAt: future, ...over });

test("approved when every rule passes", () => {
  const v = evaluatePayment(req(), policy, 0n, now);
  assert.equal(v.approved, true);
  assert.equal(v.blockedBy, null);
  assert.ok(v.checks.every((c) => c.passed));
});

test("blocked by per-payment cap, exact rule named", () => {
  const v = evaluatePayment(req({ amount: "25.0000001" }), policy, 0n, now);
  assert.equal(v.approved, false);
  assert.equal(v.blockedBy.rule, "per-payment-cap");
});

test("amount exactly at cap passes (stroop precision)", () => {
  assert.equal(evaluatePayment(req({ amount: "25" }), policy, 0n, now).approved, true);
});

test("blocked by daily cap counting spent today", () => {
  const v = evaluatePayment(req({ amount: "20" }), policy, toStroops("90"), now);
  assert.equal(v.approved, false);
  assert.equal(v.blockedBy.rule, "daily-cap");
  assert.match(v.blockedBy.detail, /110/);
});

test("blocked when recipient not allowlisted", () => {
  const v = evaluatePayment(req({ recipient: STRANGER }), policy, 0n, now);
  assert.equal(v.blockedBy.rule, "allowlisted-recipient");
});

test("blocked when request expired", () => {
  const v = evaluatePayment(req({ expiresAt: "2026-12-29T01:00:00Z" }), policy, 0n, now);
  assert.equal(v.blockedBy.rule, "request-not-expired");
});

test("invalid amounts blocked first", () => {
  for (const amount of ["0", "-5", "1.12345678", "abc", ""]) {
    const v = evaluatePayment(req({ amount }), policy, 0n, now);
    assert.equal(v.approved, false, amount);
    assert.equal(v.blockedBy.rule, "amount-valid", amount);
  }
});

test("every check is reported even when blocked (demo transparency)", () => {
  const v = evaluatePayment(req({ amount: "999", recipient: STRANGER }), policy, 0n, now);
  assert.equal(v.checks.length, 5);
  assert.equal(v.checks.filter((c) => !c.passed).length >= 2, true);
});

test("stroop conversion round-trips", () => {
  assert.equal(toStroops("1.5"), 15000000n);
  assert.equal(stroopsToXlm(15000000n), "1.5");
  assert.equal(stroopsToXlm(toStroops("0.0000001")), "0.0000001");
});

test("validatePolicy rejects bad caps and keys", () => {
  assert.deepEqual(validatePolicy(policy), []);
  assert.ok(validatePolicy({ perPaymentCapXlm: "0", dailyCapXlm: "x", allowlist: ["nope"] }).length >= 3);
});
