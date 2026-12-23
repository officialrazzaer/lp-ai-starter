// The bot builds its own closes with Meteora's library (23 Dec 2026, Guy: "I thought we were using a custom
// code setup to open and closed positions, literally like we work on in DLM agent bot"). What matters: it only
// touches a position the bot wallet owns, takes out all of it, and what it builds passes the bot's own check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import BN from 'bn.js';
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { buildClose, positionGone, PRIORITY_LAMPORTS, readClose, SOL_MINT, withPriority } from '../scripts/close-build';
import { checkCloseTx, DLMM_PROGRAM, MAX_PRIORITY_LAMPORTS, MAX_TXS_PER_CLOSE } from '../scripts/txcheck';

const wallet = Keypair.generate().publicKey;
const position = Keypair.generate().publicKey;
const poolKey = Keypair.generate().publicKey;
const token = Keypair.generate().publicKey;
const BLOCKHASH = Keypair.generate().publicKey.toBase58();

function account(owner = wallet, program = DLMM_PROGRAM) {
  return { owner: new PublicKey(program), lamports: 57_406_080, data: Buffer.concat([Buffer.alloc(8), poolKey.toBuffer(), owner.toBuffer(), Buffer.alloc(100)]) };
}
const conn = (acc: any) => ({ getAccountInfo: async () => acc, getLatestBlockhash: async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 1234 }) }) as any;

const disc = crypto.createHash('sha256').update('global:close_position_if_empty').digest().subarray(0, 8);
const closeIx = () => new TransactionInstruction({ programId: new PublicKey(DLMM_PROGRAM), keys: [{ pubkey: position, isSigner: false, isWritable: true }, { pubkey: wallet, isSigner: true, isWritable: true }, { pubkey: wallet, isSigner: true, isWritable: true }], data: disc });
const sdkTx = () => new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), closeIx());

function fakePool(o: { shares?: string; solFirst?: boolean } = {}) {
  const asked: any[] = [];
  const side = (mint: PublicKey, decimals: number) => ({ publicKey: mint, mint: { decimals } });
  const t = side(token, 6), sol = side(new PublicKey(SOL_MINT), 9);
  const shares = o.shares ?? '1000';
  const pool: any = {
    tokenX: o.solFirst ? sol : t,
    tokenY: o.solFirst ? t : sol,
    getActiveBin: async () => ({ pricePerToken: o.solFirst ? '1000' : '0.001' }),
    getPosition: async () => ({
      publicKey: position,
      positionData: {
        lowerBinId: -10, upperBinId: 20,
        // the library gives fractional totals here: building a BN from them would throw
        totalXAmount: '1500.5', totalYAmount: '2.25',
        totalXAmountExcludeTransferFee: new BN(o.solFirst ? 2_000_000_000 : 300_000_000), totalYAmountExcludeTransferFee: new BN(o.solFirst ? 300_000_000 : 2_000_000_000),
        feeXExcludeTransferFee: new BN(o.solFirst ? 100_000_000 : 50_000_000), feeYExcludeTransferFee: new BN(o.solFirst ? 50_000_000 : 100_000_000),
        positionBinData: [{ positionLiquidity: shares, positionFeeXAmount: '0', positionFeeYAmount: '0', positionRewardAmount: ['0', '0'] }],
      },
    }),
    removeLiquidity: async (a: any) => (asked.push(['remove', a]), [sdkTx()]),
    closePositionIfEmpty: async (a: any) => (asked.push(['close', a]), sdkTx()),
  };
  const opened: string[] = [];
  return { asked, opened, open: async (_: any, k: PublicKey) => (opened.push(k.toBase58()), pool) };
}

test('the preview adds liquidity and fees, prices them in SOL, and shows the rent', async () => {
  const f = fakePool();
  const e = (await readClose(conn(account()), position.toBase58(), wallet.toBase58(), f.open))!;
  assert.deepEqual(f.opened, [poolKey.toBase58()]); // the pool comes from the position itself
  assert.deepEqual(e.receive.map((r) => r.amount), [350, 2.1]);
  assert.ok(Math.abs(e.valueSol! - 2.45) < 1e-9);
  assert.equal(e.rentSol, 0.05740608);
});

test('the value is right when SOL is the first token of the pool', async () => {
  const e = (await readClose(conn(account()), position.toBase58(), wallet.toBase58(), fakePool({ solFirst: true }).open))!;
  assert.ok(Math.abs(e.valueSol! - 2.45) < 1e-9);
});

test('it takes out everything, claims, closes, and passes the check the bot runs before signing', async () => {
  const f = fakePool();
  const b = await buildClose(conn(account()), position.toBase58(), wallet.toBase58(), f.open);
  const [kind, a] = f.asked[0];
  assert.equal(kind, 'remove');
  assert.equal(a.bps.toString(), '10000');
  assert.equal(a.shouldClaimAndClose, true);
  assert.deepEqual([a.fromBinId, a.toBinId], [-10, 20]);
  assert.equal(b.lastValidBlockHeight, 1234);
  const c = checkCloseTx(b.txs[0], { wallet: wallet.toBase58(), positionId: position.toBase58() });
  assert.equal(c.ok, true, c.ok ? '' : c.reason);
});

test('a position with nothing in it is only closed', async () => {
  const f = fakePool({ shares: '0' });
  await buildClose(conn(account()), position.toBase58(), wallet.toBase58(), f.open);
  assert.deepEqual(f.asked.map((x) => x[0]), ['close']);
});

test('a position of another wallet, or an account that is not a position, is refused', async () => {
  const f = fakePool();
  const theirs = conn(account(Keypair.generate().publicKey));
  await assert.rejects(buildClose(theirs, position.toBase58(), wallet.toBase58(), f.open), /different wallet/);
  await assert.rejects(readClose(theirs, position.toBase58(), wallet.toBase58(), f.open), /different wallet/);
  await assert.rejects(buildClose(conn(account(wallet, SOL_MINT)), position.toBase58(), wallet.toBase58(), f.open), /isn't a Meteora DLMM position/);
  assert.deepEqual(f.opened, []);
});

test('a position that is gone: the preview says so and nothing is built', async () => {
  assert.equal(await readClose(conn(null), position.toBase58(), wallet.toBase58(), fakePool().open), null);
  await assert.rejects(buildClose(conn(null), position.toBase58(), wallet.toBase58(), fakePool().open), /isn't on the chain/);
});

test('the priority fee is what it says, and the biggest close stays under the cap', () => {
  const tx = withPriority(sdkTx());
  const price = Buffer.from(tx.instructions[0].data).readBigUInt64LE(1);
  assert.equal(Number((price * 400_000n) / 1_000_000n), PRIORITY_LAMPORTS);
  assert.ok(PRIORITY_LAMPORTS * MAX_TXS_PER_CLOSE <= MAX_PRIORITY_LAMPORTS);
});

test('gone means the chain no longer has the position, after a few looks', async () => {
  let n = 0;
  const lagging = { getAccountInfo: async () => (++n < 3 ? account() : null) } as any;
  assert.equal(await positionGone(lagging, position.toBase58(), 5, 1), true);
  assert.equal(await positionGone(conn(account()), position.toBase58(), 3, 1), false);
});
