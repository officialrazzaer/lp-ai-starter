// Sending for real (ticket 03, 18 Dec 2026, for AI for LPs ep 6: Guy chose to prove one real close on
// camera from a small bot wallet). What matters: the key only signs a transaction whose one signer is
// the bot wallet, a password for a different wallet is refused at start, and the result is judged
// from the chain as landed, failed or pending, never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js';
import { encryptKey } from '../scripts/keyvault';
import { judgeOutcome, loadSigner, signatureOf } from '../scripts/sender';

const FAST = { N: 2 ** 12 };

function unsigned(payer: PublicKey, extraSigner?: PublicKey): string {
  const tx = new Transaction({ feePayer: payer, recentBlockhash: Keypair.generate().publicKey.toBase58() });
  tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
  if (extraSigner) tx.add(SystemProgram.transfer({ fromPubkey: extraSigner, toPubkey: payer, lamports: 1 }));
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

test('the signer signs a transaction from the bot wallet, and the signature checks out', () => {
  const k = Keypair.generate();
  const s = loadSigner(encryptKey(k.secretKey, 'correct horse battery', FAST), 'correct horse battery', k.publicKey.toBase58());
  const signed = s.sign(unsigned(k.publicKey));
  const tx = VersionedTransaction.deserialize(Buffer.from(signed, 'base64'));
  assert.ok(tx.signatures[0].some((b) => b !== 0), 'it was signed');
  assert.equal(signatureOf(signed).length > 80, true);
});

test('a password that opens a different wallet than MY_WALLET is refused at start', () => {
  const k = Keypair.generate();
  const other = Keypair.generate().publicKey.toBase58();
  assert.throws(() => loadSigner(encryptKey(k.secretKey, 'correct horse battery', FAST), 'correct horse battery', other), /not MY_WALLET/);
});

test('the signer refuses a transaction that needs anyone else to sign', () => {
  const k = Keypair.generate();
  const s = loadSigner(encryptKey(k.secretKey, 'correct horse battery', FAST), 'correct horse battery', k.publicKey.toBase58());
  assert.throws(() => s.sign(unsigned(k.publicKey, Keypair.generate().publicKey)), /other signer/);
  assert.throws(() => s.sign(unsigned(Keypair.generate().publicKey)), /not paid by the bot wallet|other signer/);
});

test('the signer object never exposes the key', () => {
  const k = Keypair.generate();
  const s = loadSigner(encryptKey(k.secretKey, 'correct horse battery', FAST), 'correct horse battery', k.publicKey.toBase58());
  const seen = JSON.stringify(s) + Object.keys(s).join() + String(s.sign);
  assert.ok(!seen.includes(Buffer.from(k.secretKey).toString('base64')));
  assert.deepEqual(Object.keys(s).sort(), ['address', 'sign']);
});

const ok = { err: null, confirmationStatus: 'confirmed' };
test('every signature confirmed with no error is landed', () => {
  assert.deepEqual(judgeOutcome([ok, { ...ok, confirmationStatus: 'finalized' }], 100, 150), { status: 'landed' });
});

test('any signature with an error is failed, with the error', () => {
  const r = judgeOutcome([ok, { err: { InstructionError: [0, { Custom: 6003 }] }, confirmationStatus: 'confirmed' }], 100, 150);
  assert.equal(r.status, 'failed');
  assert.match((r as { reason: string }).reason, /6003/);
});

test('not seen yet, inside the block window, is pending', () => {
  assert.deepEqual(judgeOutcome([null], 100, 150), { status: 'pending' });
  assert.deepEqual(judgeOutcome([{ err: null, confirmationStatus: 'processed' }], 100, 150), { status: 'pending' });
});

// Review 18 Dec (HIGH): statuses and the block height can come from different nodes, so a close that
// landed can read as unseen just past the window. Failed only after a grace of 30 blocks.
test('just past the block window, an unseen close is still pending, not failed', () => {
  assert.deepEqual(judgeOutcome([null], 151, 150), { status: 'pending' });
});

test('not landed well past the block window is failed: it can never land now', () => {
  const r = judgeOutcome([null], 181, 150);
  assert.equal(r.status, 'failed');
  assert.match((r as { reason: string }).reason, /expired/);
});

test('in a close of several transactions, the failure says which one', () => {
  const r = judgeOutcome([ok, { err: { Custom: 1 }, confirmationStatus: 'confirmed' }], 100, 150);
  assert.match((r as { reason: string }).reason, /transaction 2 of 2/);
});
