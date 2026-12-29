# OrbitPay Guard

**Agents can pay. Policy decides if they may.**

OrbitPay Guard is an agent-payment guardrail on Stellar testnet. An AI agent
(or any automated payer) submits a payment request — amount, recipient,
purpose, expiry — and a hard policy gate checks it **before anything is
signed**:

1. Amount is a valid positive XLM value (integer-stroop precision, no float rounding at cap boundaries)
2. Within the **per-payment cap**
3. Within the **daily cap** (counting everything already approved today, UTC)
4. Recipient is on the **allowlist**
5. Request has **not expired**

If every rule passes, the payment is signed and settled on Stellar testnet
and the UI shows the transaction hash, ledger, and an explorer link. If any
rule fails, **no transaction is created** and the UI names the exact rule
that blocked it, with the numbers behind the decision.

Built for Stellar Hacks: Full Orbit. Testnet only, Friendbot-funded demo
keys, no real funds.

## Proof it runs on Stellar testnet

Demo payer: [`GAY7UQY7AD6FRKXQZL4LYJQRTUAJGNN6HXCRX4U4YJKLM44YIJ5IQBJC`](https://stellar.expert/explorer/testnet/account/GAY7UQY7AD6FRKXQZL4LYJQRTUAJGNN6HXCRX4U4YJKLM44YIJ5IQBJC)
Allowlisted recipient: [`GAVA7WTNG3T3BH6Q4H3B6Q2VST6ASO53GV2S4WJAMB4TGRURDK74YFZV`](https://stellar.expert/explorer/testnet/account/GAVA7WTNG3T3BH6Q4H3B6Q2VST6ASO53GV2S4WJAMB4TGRURDK74YFZV)

Approved payments (5 XLM each, memo "API credits for agent"):

| Transaction | Ledger |
|---|---|
| [`26579fccbe642b02599ba95bdc3f8f0561f05f490e51af935888d6db5035c019`](https://stellar.expert/explorer/testnet/tx/26579fccbe642b02599ba95bdc3f8f0561f05f490e51af935888d6db5035c019) | 6496650 |
| [`544a0512774ef4efbc2749f456670e9f78702033f1beb2fd0d39e8da3a3664dc`](https://stellar.expert/explorer/testnet/tx/544a0512774ef4efbc2749f456670e9f78702033f1beb2fd0d39e8da3a3664dc) | 6496656 |
| [`7af629b0542aa3f5aa143061a85d7283841252eb3345aa63b11da1304b32e45d`](https://stellar.expert/explorer/testnet/tx/7af629b0542aa3f5aa143061a85d7283841252eb3345aa63b11da1304b32e45d) | 6496664 |
| [`94c9befa03140e9c4cb387b88aa5eca1182f6d9e1cc6b1b140b488732066d576`](https://stellar.expert/explorer/testnet/tx/94c9befa03140e9c4cb387b88aa5eca1182f6d9e1cc6b1b140b488732066d576) | 6496782 |

Blocked examples (nothing signed): 75 XLM against a 25 XLM per-payment cap
(`per-payment-cap`), a payment to a non-allowlisted wallet
(`allowlisted-recipient`), and an expired request (`request-not-expired`).

## Run it

Requirements: Node.js 20+ and internet access to Stellar testnet Horizon +
Friendbot. No paid services, no API keys.

```bash
npm install     # one dependency: @stellar/stellar-sdk (pinned)
npm run setup   # generates fresh TESTNET keypairs, funds them via Friendbot,
                # writes secrets to .env (gitignored, mode 600, never printed)
npm start       # http://localhost:4173
npm test        # policy-engine unit tests (node:test, 10 tests)
```

Then open http://localhost:4173 and use the scenario buttons:
**Approved payment**, **Over per-payment cap**, **Unknown recipient**,
**Expired request**. You can also edit the caps in the policy panel and save;
the new policy applies to the next request.

## How it works

```
public/index.html   monochrome parallax UI: orbit hero, request form, policy panel, verdict, ledger
src/policy.js       pure policy engine — every rule check, exact blocked reason
src/stellar.js      Horizon testnet payment + lost-response hash recovery
src/server.js       node:http API; policy gate runs before signing, always
scripts/setup.js    Friendbot-funded testnet key generation into .env
test/policy.test.js unit tests for every rule and boundary
```

API:

- `GET /api/status` — payer/recipient public keys + live balances, policy, spent today, history
- `POST /api/policy` — update caps/allowlist (validated)
- `POST /api/payments` — `{amount, recipient, purpose, expiresAt}` →
  `201` + receipt `{hash, ledger, explorer}` if approved, or
  `422` + `{blockedBy: {rule, label, detail}, checks: [...]}` if blocked

Design notes:

- **Policy before signing, server-side.** The payer secret never leaves the
  server; the browser only submits requests and reads verdicts.
- **Stroop-integer math.** Caps are compared in integer stroops, so
  `25.0000001` XLM against a 25 XLM cap blocks and exactly `25` passes.
- **No double-pay on a lost response.** If submitting throws, the server
  polls Horizon for the transaction's exact hash before giving up — a
  payment that actually settled is reported as settled, never re-sent blind.
- **Purpose becomes the on-chain memo**, so the receipt on the explorer
  shows why the agent paid.

## Safety

Testnet only. `npm run setup` creates throwaway Friendbot keys; secrets live
only in `.env`, which is gitignored. Never put a mainnet secret in this demo.
