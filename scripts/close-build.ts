// Builds the close with Meteora's own library (@meteora-ag/dlmm), straight from the chain. No outside
// service prices it, builds it or sends it: what you'd get back is read from the position itself, and
// the transaction is made on this computer. It is unsigned here. txcheck and simcheck read it next.
import BN from 'bn.js';
import DLMM from '@meteora-ag/dlmm';
import { ComputeBudgetProgram, PublicKey, type Connection, type Transaction } from '@solana/web3.js';
import { COMPUTE_BUDGET_PROGRAM, DLMM_PROGRAM } from './txcheck';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
// What a close pays on top of the 0.000005 SOL network fee to be picked up quickly, per transaction.
// txcheck refuses anything over its own cap (0.002 SOL), so raising this past it stops closes working.
export const PRIORITY_LAMPORTS = 200_000; // 0.0002 SOL

export type Receive = { mint: string; decimals: number; amount: number };
export type Estimate = {
  receive: Receive[]; // liquidity and unclaimed fees, both tokens
  valueSol: number | null; // everything in SOL at the pool's price now; null when neither token is SOL
  rentSol: number; // the deposit you paid to open the position, returned when it closes
};
export type BuiltClose = { txs: string[]; lastValidBlockHeight: number };
type Pool = Pick<DLMM, 'getPosition' | 'getActiveBin' | 'removeLiquidity' | 'closePositionIfEmpty' | 'tokenX' | 'tokenY'>;
type OpenPool = (conn: Connection, pool: PublicKey) => Promise<Pool>;
const openPool: OpenPool = (conn, pool) => DLMM.create(conn, pool);

/** The position's pool and rent, or null when it isn't on the chain. Refuses a position the wallet doesn't own. */
async function findPosition(conn: Connection, positionId: string, wallet: string): Promise<{ pool: PublicKey; lamports: number } | null> {
  const acc = await conn.getAccountInfo(new PublicKey(positionId), 'confirmed');
  if (!acc) return null;
  // A Meteora position starts with an 8-byte tag, then its pool (32 bytes), then its owner (32 bytes).
  if (acc.owner.toBase58() !== DLMM_PROGRAM || acc.data.length < 72) throw new Error("that isn't a Meteora DLMM position (it may be a DAMM v2 one), and this bot only closes DLMM. Close it on Meteora");
  const owner = new PublicKey(acc.data.subarray(40, 72)).toBase58();
  if (owner !== wallet) throw new Error('that position belongs to a different wallet');
  return { pool: new PublicKey(acc.data.subarray(8, 40)), lamports: acc.lamports };
}

/** What closing would give back right now, read from the chain. Null: the position is already gone. */
export async function readClose(conn: Connection, positionId: string, wallet: string, open: OpenPool = openPool): Promise<Estimate | null> {
  const found = await findPosition(conn, positionId, wallet);
  if (!found) return null;
  const pool = await open(conn, found.pool);
  const [{ positionData: p }, active] = await Promise.all([pool.getPosition(new PublicKey(positionId)), pool.getActiveBin()]);
  const side = (t: Pool['tokenX'], amount: BN, fee: BN): Receive => ({
    mint: t.publicKey.toBase58(),
    decimals: t.mint.decimals,
    amount: Number(amount.add(fee).toString()) / 10 ** t.mint.decimals,
  });
  // The "exclude transfer fee" amounts are what reaches the wallet when a token taxes transfers.
  const x = side(pool.tokenX, p.totalXAmountExcludeTransferFee, p.feeXExcludeTransferFee);
  const y = side(pool.tokenY, p.totalYAmountExcludeTransferFee, p.feeYExcludeTransferFee);
  const price = Number(active.pricePerToken); // how much Y one X costs
  const priced = Number.isFinite(price) && price > 0;
  const valueSol = !priced ? null : y.mint === SOL_MINT ? y.amount + x.amount * price : x.mint === SOL_MINT ? x.amount + y.amount / price : null;
  return { receive: [x, y].filter((r) => r.amount > 0), valueSol, rentSol: found.lamports / 1e9 };
}

/** Adds the priority fee: PRIORITY_LAMPORTS spread over the compute limit the library already set. */
export function withPriority(tx: Transaction): Transaction {
  const limitIx = tx.instructions.find((ix) => ix.programId.toBase58() === COMPUTE_BUDGET_PROGRAM && ix.data[0] === 2);
  const units = limitIx ? Buffer.from(limitIx.data).readUInt32LE(1) : 1_400_000;
  tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Math.floor((PRIORITY_LAMPORTS * 1e6) / Math.max(units, 1)) }));
  return tx;
}

/** The whole close, unsigned: take out all the liquidity, claim the fees, close the position. No swap. */
export async function buildClose(conn: Connection, positionId: string, wallet: string, open: OpenPool = openPool): Promise<BuiltClose> {
  const found = await findPosition(conn, positionId, wallet);
  if (!found) throw new Error("that position isn't on the chain any more");
  const pool = await open(conn, found.pool);
  const user = new PublicKey(wallet);
  const position = await pool.getPosition(new PublicKey(positionId));
  const p = position.positionData;
  const none = (v: string) => Number(v) === 0;
  const empty = p.positionBinData.every((b) => [b.positionLiquidity, b.positionFeeXAmount, b.positionFeeYAmount, ...b.positionRewardAmount].every(none));
  // The library can't build a removal for a position with nothing in it, so that one is only closed.
  const built = empty
    ? [await pool.closePositionIfEmpty({ owner: user, position })]
    : await pool.removeLiquidity({ user, position: position.publicKey, fromBinId: p.lowerBinId, toBinId: p.upperBinId, bps: new BN(10_000), shouldClaimAndClose: true });
  // Its own fresh block window, so it can't expire early on a blockhash fetched before the build.
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const txs = built.map((tx) => {
    tx.feePayer = user;
    tx.recentBlockhash = blockhash;
    return withPriority(tx).serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  });
  return { txs, lastValidBlockHeight };
}

/** After a close lands: is the position really gone? Reads a few times, because one node can lag another. */
export async function positionGone(conn: Connection, positionId: string, tries = 6, waitMs = 1_500): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    if ((await conn.getAccountInfo(new PublicKey(positionId), 'confirmed')) === null) return true;
  }
  return false;
}
