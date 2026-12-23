// Prove where the money goes. The bot simulates a close (no signature needed, nothing is sent) and
// compares every account the transaction can write, before and after:
//   - anything that gains SOL must be the bot wallet, or one of its token accounts
//   - anything that gains tokens must be a token account the bot wallet owns
//   - none of the wallet's token accounts may lose tokens: a close only brings tokens in
//   - the wallet may not end up poorer than fees explain
//   - nobody gains control: the wallet stays a plain System account, and its token accounts keep
//     their owner and get no delegate and no close authority (review 27 Nov: balances alone could
//     pass a close that hands an account to someone for later)
// This trusts nobody's estimate, the bot's own preview included.
import { Connection, PublicKey, VersionedTransaction } from '@solana/web3.js';
import { MAX_PRIORITY_LAMPORTS, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './txcheck';

export type Acc = { lamports: number; owner: string; data: Buffer };
export type SimResult =
  | { ok: true; solChangeLamports: number; walletValueLamports: number; tokens: { mint: string; change: bigint }[] }
  | { ok: false; reason: string; retry?: boolean }; // retry: another trade landing between the two reads can look like this, so look again

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const BASE_FEE_ALLOWANCE = 10_000; // lamports: the signature fee is 5,000

// SPL token account layout: mint 0-32, owner 32-64, amount 64-72, delegate 72-108, close authority 129-165.
const TOKEN_ACCOUNT_SIZE = 165;
const hasDelegate = (d: Buffer) => d.readUInt32LE(72) !== 0;
const hasCloseAuthority = (d: Buffer) => d.readUInt32LE(129) !== 0;

function asToken(a: Acc | null | undefined): { mint: string; owner: string; amount: bigint } | null {
  if (!a || (a.owner !== TOKEN_PROGRAM && a.owner !== TOKEN_2022_PROGRAM)) return null;
  if (a.data.length < TOKEN_ACCOUNT_SIZE) throw new Error('a token account too short to read');
  return {
    mint: new PublicKey(a.data.subarray(0, 32)).toBase58(),
    owner: new PublicKey(a.data.subarray(32, 64)).toBase58(),
    amount: a.data.readBigUInt64LE(64),
  };
}

type SimOptions = { wallet: string; maxLossLamports?: number };

/** Never throws: anything it can't read is a refusal. */
export function checkSimulation(pre: Map<string, Acc | null>, post: Map<string, Acc | null>, o: SimOptions): SimResult {
  try {
    return check(pre, post, o);
  } catch (e) {
    return { ok: false, reason: `the simulated accounts could not be read (${(e as Error).message})` };
  }
}

function check(pre: Map<string, Acc | null>, post: Map<string, Acc | null>, o: SimOptions): SimResult {
  const maxLoss = o.maxLossLamports ?? MAX_PRIORITY_LAMPORTS + BASE_FEE_ALLOWANCE;
  let walletValue = 0; // lamports the wallet and its token accounts gained (rent in its own token accounts is still its own)
  const tokens = new Map<string, bigint>();
  let leftover = 0; // SOL that was already the wallet's, wrapped, and only gets unwrapped: not something the close pays

  for (const addr of new Set([...pre.keys(), ...post.keys()])) {
    const before = pre.get(addr) ?? null;
    const after = post.get(addr) ?? null;
    const lamportGain = (after?.lamports ?? 0) - (before?.lamports ?? 0);
    const tokAfter = asToken(after);
    const tokBefore = asToken(before);
    const walletsOwn = addr === o.wallet || tokAfter?.owner === o.wallet || (!after && tokBefore?.owner === o.wallet);

    if (addr === o.wallet) {
      if (!after || after.owner !== SYSTEM_PROGRAM || after.data.length !== 0) {
        return { ok: false, reason: 'the bot wallet would stop being a plain wallet' };
      }
    }
    if (tokBefore?.owner === o.wallet && after) {
      if (!tokAfter || tokAfter.owner !== o.wallet || after.owner !== before!.owner) {
        return { ok: false, reason: `the bot wallet's token account ${addr} would change hands` };
      }
      if (!after.data.subarray(72, 108).equals(before!.data.subarray(72, 108)) && hasDelegate(after.data)) {
        return { ok: false, reason: `the bot wallet's token account ${addr} would get a delegate, giving someone else control` };
      }
      if (!after.data.subarray(129, 165).equals(before!.data.subarray(129, 165))) {
        return { ok: false, reason: `the bot wallet's token account ${addr} would get a new close authority, giving someone else control` };
      }
    }
    if (!tokBefore && tokAfter?.owner === o.wallet && (hasDelegate(after!.data) || hasCloseAuthority(after!.data))) {
      return { ok: false, reason: `a new token account ${addr} for the bot wallet would come with a delegate or close authority, giving someone else control` };
    }
    if (addr === o.wallet || (tokAfter ?? tokBefore)?.owner === o.wallet) walletValue += lamportGain;
    if (lamportGain > 0 && !walletsOwn) {
      return { ok: false, reason: `${addr} would gain ${lamportGain / 1e9} SOL, and it is not the bot wallet's`, retry: true };
    }

    const gained = (tokAfter?.amount ?? 0n) - (tokBefore && (!tokAfter || tokBefore.mint === tokAfter.mint) ? tokBefore.amount : 0n);
    if (gained > 0n && tokAfter?.owner !== o.wallet) {
      return { ok: false, reason: `${addr} would receive tokens, and it is not owned by the bot wallet`, retry: true };
    }
    // Closing the wallet's own wrapped-SOL account turns it back into plain SOL: not a loss. The SOL itself
    // is still counted in walletValue below.
    const unwrapped = !after && tokBefore?.mint === SOL_MINT;
    if (unwrapped && tokBefore?.owner === o.wallet) leftover += before!.lamports;
    if (gained < 0n && !unwrapped && (tokBefore?.owner === o.wallet || tokAfter?.owner === o.wallet)) {
      return { ok: false, reason: `the bot wallet's token account ${addr} would lose tokens`, retry: true };
    }
    if (gained > 0n && tokAfter) tokens.set(tokAfter.mint, (tokens.get(tokAfter.mint) ?? 0n) + gained);
  }

  if (walletValue < -maxLoss) {
    return { ok: false, reason: `the bot wallet loses ${-walletValue / 1e9} SOL, more than fees explain`, retry: true };
  }
  const walletSol = (post.get(o.wallet)?.lamports ?? 0) - (pre.get(o.wallet)?.lamports ?? 0);
  return { ok: true, solChangeLamports: walletSol - leftover, walletValueLamports: walletValue, tokens: [...tokens].map(([mint, change]) => ({ mint, change })) };
}

export const toAcc = (info: { lamports: number; owner: PublicKey | string; data: Buffer | string[] } | null): Acc | null => {
  if (!info) return null;
  // A simulation gives back an account that was closed as an empty one with no SOL in it, not as missing.
  if (info.lamports === 0 && info.data.length <= 2 && !(Array.isArray(info.data) ? info.data[0] : info.data.length)) return null;
  const data = Array.isArray(info.data) ? Buffer.from(info.data[0], 'base64') : info.data;
  return { lamports: info.lamports, owner: typeof info.owner === 'string' ? info.owner : info.owner.toBase58(), data };
};

/** Simulate a close without signing it and check where the money goes. Fails closed on any RPC trouble. */
export async function simulateAndCheck(conn: Connection, base64: string, wallet: string, tries = 3): Promise<SimResult> {
  // Another trade landing between the "before" read and the simulation, someone else's in the pool or the
  // wallet's own, can look like money going missing. A real theft shows up every time, so balances are read
  // again, up to 3 times, and only a refusal that keeps coming back counts.
  let r = await simulateOnce(conn, base64, wallet);
  for (let i = 1; i < tries && !r.ok && r.retry; i++) r = await simulateOnce(conn, base64, wallet);
  return r;
}

async function simulateOnce(conn: Connection, base64: string, wallet: string): Promise<SimResult> {
  const tx = VersionedTransaction.deserialize(Buffer.from(base64, 'base64'));
  const keys = tx.message.staticAccountKeys;
  const writable = keys.filter((_, i) => tx.message.isAccountWritable(i));
  const addresses = writable.map((k) => k.toBase58());
  const before = await conn.getMultipleAccountsInfo(writable);
  const sim = await conn.simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    accounts: { encoding: 'base64', addresses },
  });
  if (sim.value.err) {
    const last = (sim.value.logs ?? []).slice(-2).join(' / ');
    return { ok: false, reason: `the simulation failed: ${JSON.stringify(sim.value.err)} ${last}` };
  }
  const after = sim.value.accounts;
  if (!after || after.length !== addresses.length) return { ok: false, reason: 'the simulation did not return every account' };
  const pre = new Map(addresses.map((a, i) => [a, toAcc(before[i] as any)]));
  const post = new Map(addresses.map((a, i) => [a, toAcc(after[i] as any)]));
  return checkSimulation(pre, post, { wallet });
}
