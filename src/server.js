import http from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { evaluatePayment, validatePolicy, toStroops, stroopsToXlm, shortKey } from "./policy.js";
import { executePayment, loadBalance, EXPLORER_ACCOUNT } from "./stellar.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// --- tiny .env loader (no dependency) ---
function loadEnv() {
  const path = join(root, ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}
loadEnv();

const payerSecret = process.env.STELLAR_PAYER_SECRET;
const recipientSecret = process.env.STELLAR_RECIPIENT_SECRET;
if (!payerSecret || !recipientSecret) {
  console.error("Missing STELLAR_PAYER_SECRET / STELLAR_RECIPIENT_SECRET. Run: npm run setup");
  process.exit(1);
}
const payerPublic = Keypair.fromSecret(payerSecret).publicKey();
const demoRecipient = Keypair.fromSecret(recipientSecret).publicKey();

// --- persisted state (policy + history), gitignored ---
const dataDir = join(root, "data");
mkdirSync(dataDir, { recursive: true });
const statePath = join(dataDir, "state.json");
let state = { policy: null, history: [] };
if (existsSync(statePath)) {
  try { state = JSON.parse(readFileSync(statePath, "utf8")); } catch { /* start fresh */ }
}
if (!state.policy) {
  state.policy = { perPaymentCapXlm: "25", dailyCapXlm: "100", allowlist: [demoRecipient] };
}
function save() { writeFileSync(statePath, JSON.stringify(state, null, 2)); }
save();

function spentTodayStroops(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  return state.history
    .filter((h) => h.status === "approved" && h.at.slice(0, 10) === day)
    .reduce((sum, h) => sum + (toStroops(h.amount) ?? 0n), 0n);
}

function json(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}

const indexHtml = readFileSync(join(root, "public", "index.html"));

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(indexHtml);
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      const [payerBalance, recipientBalance] = await Promise.all([
        loadBalance(payerPublic).catch(() => null),
        loadBalance(demoRecipient).catch(() => null),
      ]);
      return json(res, 200, {
        network: "Stellar testnet",
        payer: { publicKey: payerPublic, short: shortKey(payerPublic), balanceXlm: payerBalance, explorer: EXPLORER_ACCOUNT(payerPublic) },
        demoRecipient: { publicKey: demoRecipient, short: shortKey(demoRecipient), balanceXlm: recipientBalance, explorer: EXPLORER_ACCOUNT(demoRecipient) },
        policy: state.policy,
        spentTodayXlm: stroopsToXlm(spentTodayStroops()),
        history: state.history.slice(-20).reverse(),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/policy") {
      const body = await readJson(req);
      const policy = {
        perPaymentCapXlm: String(body.perPaymentCapXlm ?? ""),
        dailyCapXlm: String(body.dailyCapXlm ?? ""),
        allowlist: Array.isArray(body.allowlist) ? body.allowlist.map(String) : [],
      };
      const errors = validatePolicy(policy);
      if (errors.length) return json(res, 400, { error: errors.join("; ") });
      state.policy = policy;
      save();
      return json(res, 200, { policy: state.policy });
    }

    if (req.method === "POST" && url.pathname === "/api/payments") {
      const body = await readJson(req);
      const now = new Date();
      const request = {
        amount: String(body.amount ?? ""),
        recipient: String(body.recipient ?? ""),
        purpose: String(body.purpose ?? "Agent payment").slice(0, 80),
        expiresAt: body.expiresAt || new Date(now.getTime() + 15 * 60_000).toISOString(),
      };
      // 1) Policy gate. Nothing is signed unless every rule passes.
      const verdict = evaluatePayment(request, state.policy, spentTodayStroops(now), now);
      if (!verdict.approved) {
        const entry = { at: now.toISOString(), status: "blocked", ...request, blockedBy: verdict.blockedBy, checks: verdict.checks };
        state.history.push(entry); save();
        return json(res, 422, { status: "blocked", request, checks: verdict.checks, blockedBy: verdict.blockedBy });
      }
      // 2) Approved: sign and submit on Stellar testnet.
      const receipt = await executePayment({
        payerSecret, recipient: request.recipient,
        amountXlm: stroopsToXlm(toStroops(request.amount)), purpose: request.purpose,
      });
      const entry = { at: now.toISOString(), status: "approved", ...request, checks: verdict.checks, receipt };
      state.history.push(entry); save();
      return json(res, 201, { status: "approved", request, checks: verdict.checks, receipt });
    }

    return json(res, 404, { error: "not found" });
  } catch (err) {
    const detail = err?.response?.data?.extras?.result_codes || err.message;
    return json(res, 500, { error: String(detail) });
  }
});

const port = Number(process.env.PORT || 4173);
server.listen(port, () => console.log(`OrbitPay Guard on http://localhost:${port} (payer ${shortKey(payerPublic)})`));
