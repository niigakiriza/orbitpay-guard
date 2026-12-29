// Pure policy engine. No network, no signing: given a payment request and
// the current policy, return every rule check so the UI can show exactly
// which rule approved or blocked the payment.

export const RULES = {
  AMOUNT_VALID: "amount-valid",
  PER_PAYMENT_CAP: "per-payment-cap",
  DAILY_CAP: "daily-cap",
  ALLOWLIST: "allowlisted-recipient",
  EXPIRY: "request-not-expired",
};

const STROOPS_PER_XLM = 10_000_000;

// Parse an XLM amount string into integer stroops, or null if invalid.
// Integer stroops avoid float rounding at cap boundaries.
export function toStroops(amount) {
  if (typeof amount !== "string" && typeof amount !== "number") return null;
  const s = String(amount).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const stroops = BigInt(whole) * BigInt(STROOPS_PER_XLM) + BigInt(frac.padEnd(7, "0"));
  return stroops > 0n ? stroops : null;
}

export function stroopsToXlm(stroops) {
  const v = BigInt(stroops);
  const whole = v / BigInt(STROOPS_PER_XLM);
  const frac = String(v % BigInt(STROOPS_PER_XLM)).padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * @param request {amount, recipient, purpose, expiresAt} amount in XLM (string)
 * @param policy  {perPaymentCapXlm, dailyCapXlm, allowlist: string[]}
 * @param spentTodayStroops BigInt approved total for the current UTC day
 * @param now Date
 * @returns {approved, checks:[{rule,label,passed,detail}], blockedBy}
 */
export function evaluatePayment(request, policy, spentTodayStroops = 0n, now = new Date()) {
  const checks = [];
  const amount = toStroops(request.amount);
  const perCap = toStroops(policy.perPaymentCapXlm);
  const dailyCap = toStroops(policy.dailyCapXlm);

  checks.push({
    rule: RULES.AMOUNT_VALID,
    label: "Amount is valid",
    passed: amount !== null,
    detail: amount !== null
      ? `${stroopsToXlm(amount)} XLM`
      : `"${request.amount}" is not a positive XLM amount (max 7 decimals)`,
  });

  checks.push({
    rule: RULES.PER_PAYMENT_CAP,
    label: "Within per-payment cap",
    passed: amount !== null && perCap !== null && amount <= perCap,
    detail: amount !== null
      ? `${stroopsToXlm(amount)} XLM ${amount <= perCap ? "<=" : ">"} cap ${policy.perPaymentCapXlm} XLM`
      : "Skipped: invalid amount",
  });

  const projected = amount !== null ? spentTodayStroops + amount : spentTodayStroops;
  checks.push({
    rule: RULES.DAILY_CAP,
    label: "Within daily cap",
    passed: amount !== null && dailyCap !== null && projected <= dailyCap,
    detail: amount !== null
      ? `spent today ${stroopsToXlm(spentTodayStroops)} + ${stroopsToXlm(amount)} = ${stroopsToXlm(projected)} XLM ${projected <= dailyCap ? "<=" : ">"} daily cap ${policy.dailyCapXlm} XLM`
      : "Skipped: invalid amount",
  });

  const allowlisted = Array.isArray(policy.allowlist) && policy.allowlist.includes(request.recipient);
  checks.push({
    rule: RULES.ALLOWLIST,
    label: "Recipient is allowlisted",
    passed: allowlisted,
    detail: allowlisted
      ? `${shortKey(request.recipient)} is on the allowlist`
      : `${shortKey(request.recipient)} is NOT on the allowlist (${policy.allowlist.length} approved recipient${policy.allowlist.length === 1 ? "" : "s"})`,
  });

  const expiresAt = request.expiresAt ? new Date(request.expiresAt) : null;
  const notExpired = expiresAt !== null && !Number.isNaN(expiresAt.getTime()) && expiresAt > now;
  checks.push({
    rule: RULES.EXPIRY,
    label: "Request has not expired",
    passed: notExpired,
    detail: expiresAt === null || Number.isNaN(expiresAt.getTime())
      ? "No valid expiry on the request"
      : notExpired
        ? `expires ${expiresAt.toISOString()}`
        : `expired ${expiresAt.toISOString()} (now ${now.toISOString()})`,
  });

  const firstFailure = checks.find((c) => !c.passed) || null;
  return {
    approved: firstFailure === null,
    checks,
    blockedBy: firstFailure ? { rule: firstFailure.rule, label: firstFailure.label, detail: firstFailure.detail } : null,
  };
}

export function shortKey(key) {
  if (typeof key !== "string" || key.length < 12) return String(key || "");
  return `${key.slice(0, 6)}...${key.slice(-6)}`;
}

export function validatePolicy(policy) {
  const errors = [];
  if (toStroops(policy.perPaymentCapXlm) === null) errors.push("perPaymentCapXlm must be a positive XLM amount");
  if (toStroops(policy.dailyCapXlm) === null) errors.push("dailyCapXlm must be a positive XLM amount");
  if (!Array.isArray(policy.allowlist) || policy.allowlist.some((k) => !/^G[A-Z2-7]{55}$/.test(k))) {
    errors.push("allowlist must contain only Stellar public keys (G...)");
  }
  return errors;
}
