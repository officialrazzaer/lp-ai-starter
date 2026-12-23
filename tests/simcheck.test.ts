// Prove where the money goes before signing (ticket 02, 27 Nov 2026). The bot simulates the close
// and compares every writable account before and after. Anything that gains SOL or tokens must
// belong to the bot wallet. This trusts no estimate, not even the bot's own:
// a close built to pay someone else fails here even if every instruction looked normal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { checkSimulation, simulateAndCheck, toAcc, type Acc } from '../scripts/simcheck';
import { TOKEN_PROGRAM, SYSTEM_PROGRAM } from '../scripts/txcheck';

const wallet = Keypair.generate().publicKey.toBase58();
const stranger = Keypair.generate().publicKey.toBase58();
const mint = Keypair.generate().publicKey;

const sys = (lamports: number): Acc => ({ lamports, owner: SYSTEM_PROGRAM, data: Buffer.alloc(0) });
function tokenAcc(owner: string, amount: bigint, lamports = 2_039_280): Acc {
  const data = Buffer.alloc(165);
  mint.toBuffer().copy(data, 0);
  new PublicKey(owner).toBuffer().copy(data, 32);
  data.writeBigUInt64LE(amount, 64);
  return { lamports, owner: TOKEN_PROGRAM, data };
}
const opts = { wallet };

test('a close that pays the bot wallet in SOL and tokens passes, and says what it gets', () => {
  const wAta = Keypair.generate().publicKey.toBase58();
  const pre = new Map<string, Acc | null>([[wallet, sys(1_000_000_000)], [wAta, null]]);
  const post = new Map<string, Acc | null>([[wallet, sys(2_500_000_000)], [wAta, tokenAcc(wallet, 7_000n)]]);
  const r = checkSimulation(pre, post, opts);
  assert.equal(r.ok, true, r.ok ? '' : r.reason);
  if (r.ok) {
    assert.equal(r.solChangeLamports, 1_500_000_000);
    assert.deepEqual(r.tokens, [{ mint: mint.toBase58(), change: 7_000n }]);
  }
});

test('tokens landing in an account someone else owns are refused', () => {
  const theirs = Keypair.generate().publicKey.toBase58();
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [theirs, tokenAcc(stranger, 0n)]]);
  const post = new Map<string, Acc | null>([[wallet, sys(1e9 - 10_000)], [theirs, tokenAcc(stranger, 5_000n)]]);
  const r = checkSimulation(pre, post, opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /tokens/);
});

test('SOL landing anywhere but the wallet or its token accounts is refused', () => {
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [stranger, sys(0)]]);
  const post = new Map<string, Acc | null>([[wallet, sys(0.9e9)], [stranger, sys(0.1e9)]]);
  const r = checkSimulation(pre, post, opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /SOL/);
});

test('a close that leaves the wallet poorer than fees and rent explain is refused', () => {
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)]]);
  const post = new Map<string, Acc | null>([[wallet, sys(0.95e9)]]);
  const r = checkSimulation(pre, post, opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /loses/);
});

test('a token account of the wallet that loses tokens is refused: a close only brings tokens in', () => {
  const wAta = Keypair.generate().publicKey.toBase58();
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [wAta, tokenAcc(wallet, 9_000n)]]);
  const post = new Map<string, Acc | null>([[wallet, sys(1.2e9)], [wAta, tokenAcc(wallet, 1_000n)]]);
  assert.equal(checkSimulation(pre, post, opts).ok, false);
});

// Review 27 Nov (HIGH): balances alone are not enough. A close that leaves the bot wallet's token
// account with a new owner, a delegate or a close authority hands it to someone else later, and
// a wallet reassigned to another program is no longer the wallet's. Any such change is refused.
function withField(a: Acc, offset: number, bytes: Buffer): Acc {
  const data = Buffer.from(a.data);
  bytes.copy(data, offset);
  return { ...a, data };
}
const someone = () => new PublicKey(Keypair.generate().publicKey.toBase58()).toBuffer();
const coption = (key: Buffer) => Buffer.concat([Buffer.from([1, 0, 0, 0]), key]);

test("the wallet's token account changing owner is refused", () => {
  const ata = Keypair.generate().publicKey.toBase58();
  const before = tokenAcc(wallet, 10n);
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [ata, before]]);
  const post = new Map<string, Acc | null>([[wallet, sys(1.1e9)], [ata, withField(tokenAcc(wallet, 20n), 32, someone())]]);
  assert.equal(checkSimulation(pre, post, opts).ok, false);
});

test("the wallet's token account gaining a delegate is refused", () => {
  const ata = Keypair.generate().publicKey.toBase58();
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [ata, tokenAcc(wallet, 10n)]]);
  const post = new Map<string, Acc | null>([[wallet, sys(1.1e9)], [ata, withField(tokenAcc(wallet, 20n), 72, coption(someone()))]]);
  const r = checkSimulation(pre, post, opts);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /delegate|control/);
});

test("the wallet's token account gaining a close authority is refused", () => {
  const ata = Keypair.generate().publicKey.toBase58();
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [ata, tokenAcc(wallet, 10n)]]);
  const post = new Map<string, Acc | null>([[wallet, sys(1.1e9)], [ata, withField(tokenAcc(wallet, 20n), 129, coption(someone()))]]);
  assert.equal(checkSimulation(pre, post, opts).ok, false);
});

test('a new token account for the wallet that comes with a delegate is refused', () => {
  const ata = Keypair.generate().publicKey.toBase58();
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [ata, null]]);
  const post = new Map<string, Acc | null>([[wallet, sys(1.1e9)], [ata, withField(tokenAcc(wallet, 20n), 72, coption(someone()))]]);
  assert.equal(checkSimulation(pre, post, opts).ok, false);
});

test('the wallet itself handed to another program is refused', () => {
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)]]);
  const post = new Map<string, Acc | null>([[wallet, { lamports: 1.1e9, owner: TOKEN_PROGRAM, data: Buffer.alloc(0) }]]);
  assert.equal(checkSimulation(pre, post, opts).ok, false);
});

test('account data it cannot read is refused, never thrown', () => {
  const ata = Keypair.generate().publicKey.toBase58();
  const broken: Acc = { lamports: 1, owner: TOKEN_PROGRAM, data: Buffer.alloc(40) };
  const pre = new Map<string, Acc | null>([[wallet, sys(1e9)], [ata, broken]]);
  const post = new Map<string, Acc | null>([[wallet, sys(1.1e9)], [ata, broken]]);
  assert.doesNotThrow(() => checkSimulation(pre, post, opts));
});

// Review 23 Dec (HIGH, seen on 4 real wallets): a wallet with a leftover wrapped-SOL account could never close
// a SOL pool. The close unwraps it, and the simulation reports a closed account as an empty one with no SOL.
const SOL = new PublicKey('So11111111111111111111111111111111111111112');
const wsol = (amount: bigint): Acc => { const a = tokenAcc(wallet, amount, 2_039_280 + Number(amount)); SOL.toBuffer().copy(a.data, 0); return a; };
const closedAccount = () => toAcc({ lamports: 0, owner: SYSTEM_PROGRAM, data: ['', 'base64'] });

test('unwrapping the wallet own wrapped SOL passes, empty or not', () => {
  assert.equal(closedAccount(), null);
  for (const amount of [0n, 300_000_000n]) {
    const ata = Keypair.generate().publicKey.toBase58();
    const back = 2_039_280 + Number(amount);
    const r = checkSimulation(new Map([[wallet, sys(1e9)], [ata, wsol(amount)]]), new Map([[wallet, sys(1.5e9 + back)], [ata, closedAccount()]]), opts);
    assert.equal(r.ok, true, r.ok ? '' : r.reason);
    if (r.ok) assert.equal(r.solChangeLamports, 0.5e9); // what the close pays, not the wrapped SOL that was already there
  }
});

test('wrapped SOL that is closed to someone else is still refused, and so is any other token that vanishes', () => {
  const ata = Keypair.generate().publicKey.toBase58();
  const gone = new Map([[wallet, sys(1e9)], [ata, closedAccount()]]);
  assert.equal(checkSimulation(new Map([[wallet, sys(1e9)], [ata, wsol(300_000_000n)]]), gone, opts).ok, false); // the SOL never reached the wallet
  const paid = new Map([[wallet, sys(1.5e9)], [ata, closedAccount()]]); // the rent and more came back, so only the token check can catch these
  const token = checkSimulation(new Map([[wallet, sys(1e9)], [ata, tokenAcc(wallet, 5n)]]), paid, opts);
  assert.match(token.ok ? '' : token.reason, /lose tokens/);
  const stillOpen = checkSimulation(new Map([[wallet, sys(1e9)], [ata, wsol(300_000_000n)]]), new Map([[wallet, sys(1.5e9)], [ata, wsol(0n)]]), opts);
  assert.match(stillOpen.ok ? '' : stillOpen.reason, /lose tokens/);
});

// Review 23 Dec: someone else's swap between the two reads made the pool seem to gain (1 in 75 on mainnet).
test('a gain by someone else is looked at again, and refused only when it keeps coming back', async () => {
  const other = Keypair.generate().publicKey;
  const tx = new Transaction({ feePayer: new PublicKey(wallet), recentBlockhash: stranger }).add(SystemProgram.transfer({ fromPubkey: new PublicKey(wallet), toPubkey: other, lamports: 1 }));
  const b64 = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  const conn = (gains: number[]) => {
    let n = 0;
    return {
      reads: () => n,
      getMultipleAccountsInfo: async (ks: PublicKey[]) => ks.map(() => ({ lamports: 1e9, owner: SystemProgram.programId, data: Buffer.alloc(0) })),
      simulateTransaction: async (_: unknown, o: any) => { const g = gains[Math.min(n++, gains.length - 1)]; return { value: { err: null, accounts: o.accounts.addresses.map((a: string) => ({ lamports: 1e9 + (a === wallet ? 0 : g), owner: SYSTEM_PROGRAM, data: ['', 'base64'] })) } }; },
    } as any;
  };
  const once = conn([5, 0]);
  assert.equal((await simulateAndCheck(once, b64, wallet)).ok, true);
  assert.equal(once.reads(), 2);
  const always = conn([5]);
  assert.equal((await simulateAndCheck(always, b64, wallet)).ok, false);
  assert.equal(always.reads(), 3);
});

// 23 Dec 2026: a dry run on a busy wallet was refused with "the bot wallet loses 0.669 SOL". Another of its
// trades had landed between the two reads; nothing was wrong with the close.
test('a wallet that spent SOL elsewhere between the two reads is looked at again', async () => {
  const me = new PublicKey(wallet);
  const b64 = new Transaction({ feePayer: me, recentBlockhash: stranger }).add(SystemProgram.transfer({ fromPubkey: me, toPubkey: me, lamports: 1 })).serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  const conn = (before: number[]) => {
    let n = 0;
    return {
      getMultipleAccountsInfo: async (ks: PublicKey[]) => { const lamports = before[Math.min(n++, before.length - 1)]; return ks.map(() => ({ lamports, owner: SystemProgram.programId, data: Buffer.alloc(0) })); },
      simulateTransaction: async (_: unknown, o: any) => ({ value: { err: null, accounts: o.accounts.addresses.map(() => ({ lamports: 1e9, owner: SYSTEM_PROGRAM, data: ['', 'base64'] })) } }),
    } as any;
  };
  assert.equal((await simulateAndCheck(conn([1.7e9, 1e9]), b64, wallet)).ok, true);
  const r = await simulateAndCheck(conn([1.7e9]), b64, wallet);
  assert.match(r.ok ? '' : r.reason, /loses 0\.7 SOL/);
});

test('every balance refusal asks for a second look, and a control refusal never does', () => {
  const ata = Keypair.generate().publicKey.toBase58();
  const look = (pre: [string, Acc | null][], post: [string, Acc | null][]) => { const r = checkSimulation(new Map(pre), new Map(post), opts); return r.ok ? 'passed' : !!r.retry; };
  assert.equal(look([[wallet, sys(1e9)], [ata, tokenAcc(stranger, 0n)]], [[wallet, sys(1e9)], [ata, tokenAcc(stranger, 5n)]]), true);
  assert.equal(look([[wallet, sys(1e9)], [ata, tokenAcc(wallet, 5n)]], [[wallet, sys(1e9)], [ata, tokenAcc(wallet, 1n)]]), true);
  assert.equal(look([[wallet, sys(1e9)], [ata, tokenAcc(wallet, 5n)]], [[wallet, sys(1e9)], [ata, tokenAcc(stranger, 5n)]]), false);
});
