// Don't blind-sign. Before the bot signs a close, it reads every instruction in it and refuses the
// whole transaction unless each one is something it can name and expects:
//   - Meteora DLMM: only steps that take out of THIS position (remove liquidity, claim, close)
//   - token accounts: created for the bot wallet, paid by it; closed back to it; never a transfer
//   - compute budget: the priority fee, capped
//   - SOL: never. A transfer to anyone is refused
// Anything else, including a program it has never seen, is refused with the reason.
// The bot builds the close itself, so this is the second lock: it catches a close that isn't what it should
// be. It can't stop a hostile package, which would run right next to it: that is what the small wallet is for.
// No network calls here, so the tests can run it on transactions built from throwaway keys.
import crypto from 'node:crypto';
import { VersionedTransaction, type PublicKey } from '@solana/web3.js';

export const DLMM_PROGRAM = 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';

export const MAX_PRIORITY_LAMPORTS = 2_000_000; // 0.002 SOL for the whole close. close-build pays 0.0002 per transaction

// Meteora DLMM steps that only take out of a position, with where each one names the position, the
// signer and (for closes) who gets the rent back. Slots are from the IDL in @meteora-ag/dlmm 1.9
// (read 27 Nov 2026); each name's 8-byte tag is sha256("global:<name>"). A close is normally
// remove_liquidity_by_range2, claim_fee2 and close_position_if_empty.
type Layout = { position: number; sender: number; rentReceiver?: number };
export const TAKE_OUT: Record<string, Layout> = {
  remove_liquidity: { position: 0, sender: 11 },
  remove_liquidity2: { position: 0, sender: 9 },
  remove_liquidity_by_range: { position: 0, sender: 11 },
  remove_liquidity_by_range2: { position: 0, sender: 9 },
  remove_all_liquidity: { position: 0, sender: 11 },
  claim_fee: { position: 1, sender: 4 },
  claim_fee2: { position: 1, sender: 2 },
  claim_reward: { position: 1, sender: 4 },
  claim_reward2: { position: 1, sender: 2 },
  close_position: { position: 0, sender: 4, rentReceiver: 5 },
  close_position2: { position: 0, sender: 1, rentReceiver: 2 },
  close_position_if_empty: { position: 0, sender: 1, rentReceiver: 2 },
};
const discriminator = (name: string) => crypto.createHash('sha256').update(`global:${name}`).digest().subarray(0, 8).toString('hex');
const TAKE_OUT_BY_DISC = new Map(Object.keys(TAKE_OUT).map((n) => [discriminator(n), n]));
export const MAX_TXS_PER_CLOSE = 3; // one covers 70 bins, so up to 210. Close a wider one on Meteora

export type CheckOptions = {
  wallet: string; // the bot wallet, the only signer allowed
  positionId: string; // the position this close is for
  maxPriorityLamports?: number;
};
export type CheckResult = { ok: true; steps: string[]; priorityLamports: number } | { ok: false; reason: string };

/** Never throws: anything it can't read is a refusal. */
export function checkCloseTx(base64: string, o: CheckOptions): CheckResult {
  try {
    return check(base64, o);
  } catch (e) {
    return { ok: false, reason: `it could not be read (${(e as Error).message})` };
  }
}

function check(base64: string, o: CheckOptions): CheckResult {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(base64, 'base64'));
  } catch {
    return { ok: false, reason: 'not a transaction the bot can read' };
  }
  const m = tx.message;
  if (m.addressTableLookups.length) return { ok: false, reason: 'it uses address lookup tables, so not every account can be read' };
  const keys: PublicKey[] = m.staticAccountKeys;
  const key = (i: number) => keys[i]?.toBase58() ?? '?';
  if (m.header.numRequiredSignatures !== 1 || key(0) !== o.wallet) {
    return { ok: false, reason: 'it must be paid for and signed by the bot wallet alone' };
  }

  const maxPriority = o.maxPriorityLamports ?? MAX_PRIORITY_LAMPORTS;
  let unitPrice = 0n; // micro-lamports per compute unit
  let unitLimit = 1_400_000; // the most a transaction can use when no limit is set
  let meteoraSteps = 0;
  const steps: string[] = [];

  for (const [n, ix] of m.compiledInstructions.entries()) {
    const program = key(ix.programIdIndex);
    const data = Buffer.from(ix.data);
    const acc = (i: number) => key(ix.accountKeyIndexes[i]);
    const at = `step ${n + 1}`;
    const refuse = (why: string): CheckResult => ({ ok: false, reason: `${at}: ${why}` });

    if (program === DLMM_PROGRAM) {
      const name = TAKE_OUT_BY_DISC.get(data.subarray(0, 8).toString('hex'));
      if (!name) return refuse('a Meteora instruction that is not remove, claim or close');
      const slots = TAKE_OUT[name];
      if (acc(slots.position) !== o.positionId) return refuse(`Meteora ${name} on a different position`);
      if (acc(slots.sender) !== o.wallet) return refuse(`Meteora ${name} signed for by someone other than the bot wallet`);
      if (slots.rentReceiver != null && acc(slots.rentReceiver) !== o.wallet) return refuse(`Meteora ${name} pays the position's rent to someone else`);
      meteoraSteps++;
      steps.push(`Meteora: ${name.startsWith('remove') ? 'take out the liquidity' : name.startsWith('claim_fee') ? 'claim the fees' : name.startsWith('claim_reward') ? 'claim the rewards' : 'close the position'} (${name})`);
    } else if (program === ATA_PROGRAM) {
      if (!(data.length === 0 || data[0] === 0 || data[0] === 1)) return refuse('a token-account instruction other than create');
      if (acc(0) !== o.wallet || acc(2) !== o.wallet) return refuse('a token account created for someone other than the bot wallet');
      steps.push('create a token account for the bot wallet');
    } else if (program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM) {
      if (data[0] === 9) {
        if (acc(1) !== o.wallet || acc(2) !== o.wallet) return refuse('a token account closed to someone other than the bot wallet');
        steps.push('close an empty token account back to the bot wallet');
      } else if (data[0] === 17) {
        steps.push('sync wrapped SOL');
      } else {
        return refuse(`a token instruction (${data[0]}) that could move tokens`);
      }
    } else if (program === COMPUTE_BUDGET_PROGRAM) {
      if (data[0] === 2 && data.length === 5) unitLimit = data.readUInt32LE(1);
      else if (data[0] === 3 && data.length === 9) unitPrice = data.readBigUInt64LE(1);
      else return refuse('a compute-budget instruction other than limit or price');
    } else if (program === SYSTEM_PROGRAM) {
      const sends = data.length === 12 && data.readUInt32LE(0) === 2;
      return refuse(sends ? `a transfer of ${Number(data.readBigUInt64LE(4)) / 1e9} SOL to ${acc(1)}. A close never sends SOL to anyone` : 'a System instruction, which a close never needs');
    } else {
      return refuse(`an unknown program ${program}`);
    }
  }

  if (!meteoraSteps) return { ok: false, reason: 'it does not close anything on Meteora' };
  const priority = Number((unitPrice * BigInt(unitLimit)) / 1_000_000n);
  if (priority > maxPriority) return { ok: false, reason: `the priority fee of ${priority / 1e9} SOL is over the ${maxPriority / 1e9} SOL cap` };
  steps.push(`priority fee up to ${priority / 1e9} SOL`);
  return { ok: true, steps, priorityLamports: priority };
}

