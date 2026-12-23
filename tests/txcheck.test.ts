// Don't blind-sign (ticket 02, 27 Nov 2026). The bot signs only a transaction it can read in full:
// Meteora's close steps for THIS position, the bot wallet's own token accounts and a capped priority
// fee. The bot builds its own closes (23 Dec 2026), so no close ever sends SOL to anyone, and any
// transfer is refused, whoever it is to. This is the second lock, for the day a package goes bad.
// Guy, 27 Nov: "dont want anyone making a vulnerable tool".
// Every transaction here is built from a throwaway key: no real wallet in the tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { checkCloseTx, DLMM_PROGRAM, ATA_PROGRAM, TOKEN_PROGRAM, TAKE_OUT } from '../scripts/txcheck';

const wallet = Keypair.generate().publicKey;
const position = Keypair.generate().publicKey;
const stranger = Keypair.generate().publicKey;
const opts = { wallet: wallet.toBase58(), positionId: position.toBase58() };

const disc = (name: string) => crypto.createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
const acct = (k: PublicKey, w = true) => ({ pubkey: k, isSigner: false, isWritable: w });
// A Meteora instruction with the position, signer and rent receiver in the slots the IDL gives.
function dlmm(name: string, over: { position?: PublicKey; sender?: PublicKey; rent?: PublicKey } = {}) {
  const l = TAKE_OUT[name] ?? { position: 0, sender: 1 };
  const n = Math.max(l.position, l.sender, l.rentReceiver ?? 0) + 2;
  const keys = Array.from({ length: n }, () => acct(Keypair.generate().publicKey));
  keys[l.position] = acct(over.position ?? position);
  keys[l.sender] = { pubkey: over.sender ?? wallet, isSigner: (over.sender ?? wallet).equals(wallet), isWritable: true };
  if (l.rentReceiver != null) keys[l.rentReceiver] = acct(over.rent ?? wallet);
  return new TransactionInstruction({ programId: new PublicKey(DLMM_PROGRAM), keys, data: Buffer.concat([disc(name), Buffer.alloc(8)]) });
}
const ataIdem = (owner = wallet, payer = wallet) =>
  new TransactionInstruction({ programId: new PublicKey(ATA_PROGRAM), keys: [{ pubkey: payer, isSigner: true, isWritable: true }, acct(Keypair.generate().publicKey), acct(owner, false), acct(Keypair.generate().publicKey, false), acct(SystemProgram.programId, false), acct(new PublicKey(TOKEN_PROGRAM), false)], data: Buffer.from([1]) });
const tokenIx = (kind: number, dest = wallet) =>
  new TransactionInstruction({ programId: new PublicKey(TOKEN_PROGRAM), keys: [acct(Keypair.generate().publicKey), acct(dest), { pubkey: wallet, isSigner: true, isWritable: false }], data: Buffer.from([kind, ...Buffer.alloc(8)]) });
const pay = (lamports: number, to: PublicKey) => SystemProgram.transfer({ fromPubkey: wallet, toPubkey: to, lamports });

function b64(ixs: TransactionInstruction[], feePayer = wallet): string {
  const tx = new Transaction({ feePayer, recentBlockhash: Keypair.generate().publicKey.toBase58() });
  tx.add(...ixs);
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}
const goodClose = () => [
  ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 101479 }),
  ComputeBudgetProgram.setComputeUnitLimit({ units: 507756 }),
  ataIdem(), ataIdem(),
  dlmm('remove_liquidity_by_range2'), dlmm('claim_fee2'), dlmm('close_position_if_empty'),
  tokenIx(9),
];

test('the close that Meteora\'s library builds passes', () => {
  const r = checkCloseTx(b64(goodClose()), opts);
  assert.equal(r.ok, true, r.ok ? '' : r.reason);
});

test('a transfer of SOL to anyone is refused, with the amount and the address', () => {
  const r = checkCloseTx(b64([...goodClose(), pay(1_855_569, stranger)]), opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, new RegExp(`0.001855569 SOL to ${stranger.toBase58()}`));
  assert.equal(checkCloseTx(b64([...goodClose(), pay(1, stranger)]), opts).ok, false);
});

test('a program the bot does not know is refused, by name', () => {
  const unknown = new TransactionInstruction({ programId: stranger, keys: [], data: Buffer.from([1]) });
  const r = checkCloseTx(b64([...goodClose(), unknown]), opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, new RegExp(stranger.toBase58()));
});

test('a Meteora instruction that ADDS liquidity is refused: a close only takes out', () => {
  const r = checkCloseTx(b64([...goodClose(), dlmm('add_liquidity_by_strategy2')]), opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /Meteora/);
});

test('a Meteora instruction on a different position is refused, even if our position sits in another slot', () => {
  const other = dlmm('remove_liquidity_by_range2', { position: Keypair.generate().publicKey });
  other.keys[1] = acct(position); // our position in the wrong slot does not count
  const r = checkCloseTx(b64([other]), opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /different position/);
});

test("a close whose rent goes to someone else is refused", () => {
  const r = checkCloseTx(b64([...goodClose().slice(0, 6), dlmm('close_position_if_empty', { rent: stranger })]), opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /rent/);
});

test('the slots match the three steps of a close (from the Meteora IDL)', () => {
  assert.deepEqual(TAKE_OUT.remove_liquidity_by_range2, { position: 0, sender: 9 });
  assert.deepEqual(TAKE_OUT.claim_fee2, { position: 1, sender: 2 });
  assert.deepEqual(TAKE_OUT.close_position_if_empty, { position: 0, sender: 1, rentReceiver: 2 });
});

test('broken instruction data is refused, never thrown', () => {
  const short = (programId: string, data: number[]) => new TransactionInstruction({ programId: new PublicKey(programId), keys: [], data: Buffer.from(data) });
  for (const bad of [short('ComputeBudget111111111111111111111111111111', [2, 1]), short('ComputeBudget111111111111111111111111111111', [3]), short('11111111111111111111111111111111', [2, 0, 0, 0])]) {
    const r = checkCloseTx(b64([...goodClose(), bad]), opts);
    assert.equal(r.ok, false);
  }
});

test('a token transfer is refused, and a token account may only be closed back to the wallet', () => {
  assert.equal(checkCloseTx(b64([...goodClose(), tokenIx(3)]), opts).ok, false); // Transfer
  assert.equal(checkCloseTx(b64([...goodClose(), tokenIx(12)]), opts).ok, false); // TransferChecked
  assert.equal(checkCloseTx(b64([...goodClose(), tokenIx(4)]), opts).ok, false); // Approve
  assert.equal(checkCloseTx(b64([...goodClose(), tokenIx(9, stranger)]), opts).ok, false); // close to someone else
});

test('a token account created for someone else is refused', () => {
  assert.equal(checkCloseTx(b64([...goodClose(), ataIdem(stranger)]), opts).ok, false);
});

test('a transaction someone else pays for or must also sign is refused', () => {
  assert.equal(checkCloseTx(b64(goodClose(), stranger), opts).ok, false);
});

test('a priority fee above the cap is refused', () => {
  const pricey = [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000_000 }), ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...goodClose().slice(2)];
  const r = checkCloseTx(b64(pricey), opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /priority fee/);
});

test('a transaction that does no Meteora close at all is refused', () => {
  assert.equal(checkCloseTx(b64([ataIdem()]), opts).ok, false);
});

test('bytes that are not a transaction are refused, not thrown', () => {
  const r = checkCloseTx('bm90IGEgdHg=', opts);
  assert.equal(r.ok, false);
});
