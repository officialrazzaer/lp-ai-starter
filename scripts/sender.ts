// Sending for real. Only used when DRY_RUN=false in .env.
//   - The key is decrypted once at start from BOT_KEY_ENCRYPTED with the password you type, checked to
//     be MY_WALLET's, and kept inside sign(): nothing else can read it, and it is never written anywhere.
//   - sign() refuses any transaction that needs a signature from anyone but the bot wallet.
//   - The result is read from the chain: landed, failed or pending. Once the block window has passed,
//     a transaction that hasn't landed never can, so that is failed, not pending. Nothing is ever resent.
import { Connection, Keypair, VersionedTransaction } from '@solana/web3.js';
import { decryptKey } from './keyvault';
import { base58 } from './make-wallet';

export type Outcome = { status: 'landed' } | { status: 'failed'; reason: string } | { status: 'pending' };
export type Signer = { address: string; sign(base64: string): string };
type Status = { err: unknown; confirmationStatus?: string | null } | null;

export function loadSigner(stored: string, password: string, wallet: string): Signer {
  const kp = Keypair.fromSecretKey(decryptKey(stored, password));
  const address = kp.publicKey.toBase58();
  if (address !== wallet) throw new Error(`that key is for ${address}, not MY_WALLET (${wallet}). Nothing will be signed.`);
  return {
    address,
    sign(base64: string): string {
      const tx = VersionedTransaction.deserialize(Buffer.from(base64, 'base64'));
      const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
      if (signers[0] !== address) throw new Error('refused to sign: the transaction is not paid by the bot wallet');
      if (signers.length !== 1) throw new Error(`refused to sign: it needs an other signer (${signers.slice(1).join(', ')})`);
      tx.sign([kp]);
      return Buffer.from(tx.serialize()).toString('base64');
    },
  };
}

/** The transaction's id: its first signature, the one Solscan shows. */
export function signatureOf(signedBase64: string): string {
  return base58(VersionedTransaction.deserialize(Buffer.from(signedBase64, 'base64')).signatures[0]);
}

// The statuses and the block height can come from different RPC nodes, so a close that landed can
// read as unseen just after its window closes. Only this far past the window is "never landed" sure.
export const EXPIRY_GRACE_BLOCKS = 30;

export function judgeOutcome(statuses: Status[], blockHeight: number, lastValidBlockHeight: number): Outcome {
  const n = statuses.length;
  const i = statuses.findIndex((s) => s?.err);
  if (i >= 0) return { status: 'failed', reason: `${n > 1 ? `transaction ${i + 1} of ${n}: ` : ''}${JSON.stringify(statuses[i]!.err)}` };
  const done = (s: Status) => s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized';
  if (n > 0 && statuses.every(done)) return { status: 'landed' };
  if (blockHeight > lastValidBlockHeight + EXPIRY_GRACE_BLOCKS) return { status: 'failed', reason: 'expired: it never landed before its block window closed, so it never can' };
  return { status: 'pending' };
}

/** Reads the chain every 2 s until the close has landed, failed or the wait runs out. Never sends anything. */
export async function waitForOutcome(conn: Connection, signatures: string[], lastValidBlockHeight: number, maxWaitMs = 150_000): Promise<Outcome> {
  const until = Date.now() + maxWaitMs;
  let last: Outcome = { status: 'pending' };
  while (Date.now() < until) {
    try {
      const [st, height] = await Promise.all([
        conn.getSignatureStatuses(signatures, { searchTransactionHistory: true }),
        conn.getBlockHeight('confirmed'),
      ]);
      last = judgeOutcome(st.value as Status[], height, lastValidBlockHeight);
      if (last.status !== 'pending') return last;
    } catch {
      // A failed read is not an answer: keep reading until the wait runs out, then say pending.
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return last;
}

/** Hands one signed transaction to the network. The node simulates it first and refuses one that would fail. */
export async function broadcast(conn: Connection, signedBase64: string): Promise<void> {
  await conn.sendRawTransaction(Buffer.from(signedBase64, 'base64'), { preflightCommitment: 'confirmed' });
}
