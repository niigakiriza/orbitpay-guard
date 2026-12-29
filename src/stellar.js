import { Keypair, Horizon, TransactionBuilder, Operation, Asset, Networks, Memo } from "@stellar/stellar-sdk";

export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const EXPLORER_TX = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const EXPLORER_ACCOUNT = (key) => `https://stellar.expert/explorer/testnet/account/${key}`;

export const server = new Horizon.Server(HORIZON_URL);

export async function fundWithFriendbot(publicKey) {
  const res = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`Friendbot failed for ${publicKey}: HTTP ${res.status}`);
  return res.json();
}

export async function loadBalance(publicKey) {
  const account = await server.loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === "native");
  return native ? native.balance : "0";
}

// Execute one approved payment on Stellar testnet. Caller must have run the
// policy engine first; this function only signs and submits.
export async function executePayment({ payerSecret, recipient, amountXlm, purpose }) {
  const payer = Keypair.fromSecret(payerSecret);
  const account = await server.loadAccount(payer.publicKey());
  const fee = await server.fetchBaseFee();
  const memoText = String(purpose || "OrbitPay Guard").slice(0, 28);
  const tx = new TransactionBuilder(account, {
    fee: String(fee),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.payment({ destination: recipient, asset: Asset.native(), amount: String(amountXlm) }))
    .addMemo(Memo.text(memoText))
    .setTimeout(120)
    .build();
  tx.sign(payer);
  const hash = tx.hash().toString("hex");
  try {
    const result = await server.submitTransaction(tx);
    return { hash: result.hash, ledger: result.ledger, successful: result.successful, explorer: EXPLORER_TX(result.hash) };
  } catch (err) {
    // A lost response does not mean a lost transaction. Before giving up,
    // ask Horizon whether this exact hash landed, so a caller retry can
    // never double-pay a payment that actually settled.
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const found = await server.transactions().transaction(hash).call();
        return { hash, ledger: found.ledger, successful: found.successful, explorer: EXPLORER_TX(hash) };
      } catch { /* not landed yet */ }
    }
    throw err;
  }
}
