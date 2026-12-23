// The whole tap flow in dry run, with fakes for Telegram and the chain (ticket 02, 27 Nov 2026; built
// by our own code since 23 Dec, Guy: "I thought we were using a custom code setup").
// What matters: a Close tap only previews; Confirm builds, checks and simulates; dry run sends
// nothing; a close that fails a check is refused and nothing is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { Confirmations, parseTap } from '../scripts/buttons';
import { SOL_MINT, type BuiltClose, type Estimate } from '../scripts/close-build';
import { onTap, type Deps } from '../scripts/close-flow';
import { DLMM_PROGRAM } from '../scripts/txcheck';
import type { SimResult } from '../scripts/simcheck';
import type { Outcome } from '../scripts/sender';

const wallet = Keypair.generate().publicKey;
const position = Keypair.generate().publicKey.toBase58();
const MINT = Keypair.generate().publicKey.toBase58();

function closeTx(extra: TransactionInstruction[] = []): string {
  const disc = crypto.createHash('sha256').update('global:close_position_if_empty').digest().subarray(0, 8);
  const tx = new Transaction({ feePayer: wallet, recentBlockhash: Keypair.generate().publicKey.toBase58() });
  tx.add(
    new TransactionInstruction({ programId: new PublicKey(DLMM_PROGRAM), keys: [{ pubkey: new PublicKey(position), isSigner: false, isWritable: true }, { pubkey: wallet, isSigner: true, isWritable: true }, { pubkey: wallet, isSigner: true, isWritable: true }], data: disc }),
    ...extra,
  );
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

function harness(over: { build?: Partial<BuiltClose>; est?: Estimate | null; sim?: SimResult; live?: { height?: number; outcomes?: Outcome[]; sendThrows?: boolean; gone?: boolean } } = {}) {
  const said: { text: string; buttons?: { text: string; data: string }[] }[] = [];
  const calls: string[] = [];
  const records: Record<string, unknown>[] = [];
  const sent: string[] = [];
  const signedIn: string[] = [];
  const outcomeAsked: string[] = [];
  let t = 0;
  const d: Deps = {
    wallet: wallet.toBase58(),
    dryRun: true,
    confirmations: new Confirmations(),
    pairName: () => 'KIBO/SOL',
    readClose: async () => (calls.push('read'), over.est !== undefined ? over.est : { receive: [{ mint: MINT, decimals: 6, amount: 147759.46692 }, { mint: SOL_MINT, decimals: 9, amount: 1.5 }], valueSol: 1.71, rentSol: 0.0574 }),
    buildClose: async () => (calls.push('build'), { txs: [closeTx()], lastValidBlockHeight: 1000, ...over.build }),
    simulate: async () => over.sim ?? { ok: true, solChangeLamports: 1_502_584_503, walletValueLamports: 1_502_584_503, tokens: [{ mint: MINT, change: 147759466920n }] },
    say: async (text, buttons) => void said.push({ text, buttons }),
    record: (e) => void records.push(e),
    now: () => t,
    isStopped: () => false,
    unconfirmed: new Map(),
    ...(over.live
      ? {
          dryRun: false,
          send: {
            sign: (b64: string) => (signedIn.push(b64), `SIGNED:${b64}`),
            signatureOf: (b64: string) => `sig-${signedIn.indexOf(b64.replace('SIGNED:', ''))}`,
            blockHeight: async () => over.live!.height ?? 900,
            broadcast: async (b64: string) => {
              sent.push(b64);
              if (over.live!.sendThrows) throw new Error('Transaction simulation failed');
            },
            outcome: async (sig: string) => (outcomeAsked.push(sig), over.live!.outcomes?.[outcomeAsked.length - 1] ?? { status: 'landed' as const }),
            gone: async () => over.live!.gone ?? true,
          },
        }
      : {}),
  };
  const tapButton = async (label: string) => {
    const b = said.at(-1)?.buttons?.find((x) => x.text === label);
    assert.ok(b, `no ${label} button`);
    await onTap(parseTap(b.data)!, d);
  };
  return { d, said, calls, records, sent, signedIn, outcomeAsked, tapButton, advance: (ms: number) => void (t += ms) };
}

test('Close only previews: no transaction is built until Confirm', async () => {
  const h = harness();
  await onTap({ kind: 'close', value: position }, h.d);
  assert.deepEqual(h.calls, ['read']);
  assert.match(h.said[0].text, /147,759\.4669 KIBO \+ 1\.5 SOL, about 1\.71 SOL in all, plus 0\.0574 SOL of rent back/);
  assert.match(h.said[0].text, /Close KIBO\/SOL\?/);
  assert.match(h.said[0].text, /DRY RUN/);
  assert.deepEqual(h.said[0].buttons?.map((b) => b.text), ['Confirm', 'Cancel']);
});

// 23 Dec 2026: the recorded clip said "1,553.1658 7s9M…y9i5", which tells nobody which token they get back.
test('A token is named only when the pair name leaves no doubt which one it is', async () => {
  const other = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const h = harness({ est: { receive: [{ mint: MINT, decimals: 6, amount: 5 }, { mint: other, decimals: 6, amount: 2 }], valueSol: null, rentSol: 0.05 } });
  await onTap({ kind: 'close', value: position }, h.d);
  assert.match(h.said[0].text, /5 \S{4}…\S{4} \+ 2 EPjF…Dt1v/);
  const n = harness();
  n.d.pairName = () => 'AAAA…BBBB'; // LP Agent hasn't named this position yet
  await onTap({ kind: 'close', value: position }, n.d);
  assert.match(n.said[0].text, /147,759\.4669 \S{4}…\S{4} \+ 1\.5 SOL/);
});

test('Confirm in dry run builds, checks and simulates, says what it would get, and sends nothing', async () => {
  const h = harness();
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
  assert.deepEqual(h.calls, ['read', 'build']);
  assert.deepEqual(h.sent, []);
  const last = h.said.at(-1)!.text;
  assert.match(last, /DRY RUN for KIBO\/SOL: every check passed, nothing was sent/);
  assert.match(last, /\+1\.5026 SOL/);
  assert.match(last, /\+147,759\.4669 KIBO/);
  assert.equal(h.records.at(-1)?.result, 'dry run passed');
});

test('Confirm twice does nothing the second time', async () => {
  const h = harness();
  await onTap({ kind: 'close', value: position }, h.d);
  const confirmData = h.said[0].buttons!.find((b) => b.text === 'Confirm')!.data;
  await onTap(parseTap(confirmData)!, h.d);
  await onTap(parseTap(confirmData)!, h.d);
  assert.equal(h.calls.filter((c) => c === 'build').length, 1);
  assert.match(h.said.at(-1)!.text, /already used/);
});

test('Confirm after 2 minutes is refused and builds nothing', async () => {
  const h = harness();
  await onTap({ kind: 'close', value: position }, h.d);
  h.advance(2 * 60_000 + 1);
  await h.tapButton('Confirm');
  assert.ok(!h.calls.includes('build'));
  assert.match(h.said.at(-1)!.text, /expired/);
});

test('Cancel builds nothing', async () => {
  const h = harness();
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Cancel');
  assert.ok(!h.calls.includes('build'));
  assert.match(h.said.at(-1)!.text, /Cancelled/);
});

test('a close carrying a transfer to a stranger is refused, with the address', async () => {
  const stranger = Keypair.generate().publicKey;
  const h = harness({ build: { txs: [closeTx([SystemProgram.transfer({ fromPubkey: wallet, toPubkey: stranger, lamports: 1_855_569 })])] } });
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
  assert.match(h.said.at(-1)!.text, new RegExp(`Refused.*${stranger.toBase58()}`));
});

test('a close whose simulation pays someone else is refused', async () => {
  const h = harness({ sim: { ok: false, reason: 'X would receive tokens, and it is not owned by the bot wallet' } });
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
  assert.match(h.said.at(-1)!.text, /Refused.*not owned by the bot wallet/);
});

// Review 27 Nov (HIGH): the fee caps were per transaction, so a build of many transactions
// each at the cap would pass. A close is at most 3 transactions, and the caps are for all of them.
test('a close of more than 3 transactions is refused', async () => {
  const h = harness({ build: { txs: [closeTx(), closeTx(), closeTx(), closeTx()] } });
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
  assert.match(h.said.at(-1)!.text, /Refused.*4 transactions/);
});

test('priority fees are capped across the whole close, not per transaction', async () => {
  const pricey = () => closeTx([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_200_000 })]);
  const h = harness({ build: { txs: [pricey(), pricey()] } });
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
  assert.match(h.said.at(-1)!.text, /Refused.*priority fees add up to 0\.0024/);
});

test('losses are capped across the whole close, not per transaction', async () => {
  const h = harness({ build: { txs: [closeTx(), closeTx(), closeTx()] }, sim: { ok: true, solChangeLamports: -2_500_000, walletValueLamports: -2_500_000, tokens: [] } });
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
  assert.match(h.said.at(-1)!.text, /Refused.*loses/);
});

// /stop (ticket 05, 27 Nov 2026): one command turns every button off until the bot restarts, and a
// Confirm already in progress is stopped before the last step, not after.
test('after /stop, a Close tap reads and builds nothing', async () => {
  const h = harness();
  h.d.isStopped = () => true;
  await onTap({ kind: 'close', value: position }, h.d);
  assert.deepEqual(h.calls, []);
  assert.match(h.said.at(-1)!.text, /Buttons are off/);
});

test('a /stop that arrives while a Confirm is being checked stops it before the end', async () => {
  const h = harness();
  let stopped = false;
  h.d.isStopped = () => stopped;
  const realSim = h.d.simulate;
  h.d.simulate = async (b) => { stopped = true; return realSim(b); }; // /stop lands mid-check
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
  assert.match(h.said.at(-1)!.text, /Buttons are off/);
  assert.doesNotMatch(h.said.at(-1)!.text, /every check passed/);
});

// Review 27 Nov (MEDIUM): two previews of one position give two live Confirms. Only one close of a
// position may be in progress at a time; the second is refused, not built.
test('a second Confirm for the same position while the first is still running is refused', async () => {
  const h = harness();
  await onTap({ kind: 'close', value: position }, h.d);
  const first = h.said.at(-1)!.buttons!.find((b) => b.text === 'Confirm')!.data;
  await onTap({ kind: 'close', value: position }, h.d);
  const second = h.said.at(-1)!.buttons!.find((b) => b.text === 'Confirm')!.data;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const realSim = h.d.simulate;
  h.d.simulate = async (b) => { await gate; return realSim(b); };
  const a = onTap(parseTap(first)!, h.d);
  await new Promise((r) => setImmediate(r));
  await onTap(parseTap(second)!, h.d);
  assert.match(h.said.at(-1)!.text, /already being closed/);
  release();
  await a;
  assert.equal(h.calls.filter((c) => c === 'build').length, 1);
});

// Sending for real (ticket 03, 18 Dec 2026). Guy chose to prove one real close on camera from a small
// bot wallet. What matters: the close goes only after every check passed, it is sent once, its result
// is read from the chain, and a failed close is never sent again.
const closeAndConfirm = async (h: ReturnType<typeof harness>) => {
  await onTap({ kind: 'close', value: position }, h.d);
  await h.tapButton('Confirm');
};

test('live: Confirm signs the checked close, lands it once, and posts the Solscan link', async () => {
  const h = harness({ live: {} });
  await closeAndConfirm(h);
  assert.deepEqual(h.sent, h.signedIn.map((b) => `SIGNED:${b}`));
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.outcomeAsked, ['sig-0']);
  const last = h.said.at(-1)!.text;
  assert.match(last, /Closed KIBO\/SOL/);
  assert.match(last, /solscan\.io\/tx\/sig-0/);
  assert.equal(h.records.at(-1)?.result, 'landed');
});

test('live: the preview says Confirm sends for real', async () => {
  const h = harness({ live: {} });
  await onTap({ kind: 'close', value: position }, h.d);
  assert.match(h.said[0].text, /LIVE/);
  assert.doesNotMatch(h.said[0].text, /DRY RUN/);
});

test('live: a close that fails a check is never signed', async () => {
  const h = harness({ live: {}, sim: { ok: false, reason: 'X would receive tokens' } });
  await closeAndConfirm(h);
  assert.deepEqual(h.signedIn, []);
  assert.equal(h.sent.length, 0);
});

test('live: a failed close says so, is not sent again, and the button stays spent', async () => {
  const h = harness({ live: { outcomes: [{ status: 'failed', reason: '{"InstructionError":[0,{"Custom":6003}]}' }] } });
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 1);
  assert.match(h.said.at(-1)!.text, /did not go through.*6003/s);
  assert.match(h.said.at(-1)!.text, /not be sent again/);
  assert.equal(h.records.at(-1)?.result, 'failed');
});

test('live: when the sending call errors, the chain is still read and nothing is resent', async () => {
  const h = harness({ live: { sendThrows: true, outcomes: [{ status: 'failed', reason: 'expired: never landed' }] } });
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.outcomeAsked, ['sig-0']);
  assert.match(h.said.at(-1)!.text, /did not go through/);
});

test('live: still pending says check Solscan, and does not send again', async () => {
  const h = harness({ live: { outcomes: [{ status: 'pending' }] } });
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 1);
  assert.match(h.said.at(-1)!.text, /not confirmed yet.*solscan\.io\/tx\/sig-0/s);
});

test('live: a close built too long ago (block window nearly gone) is refused, not signed', async () => {
  const h = harness({ live: { height: 990 } });
  await closeAndConfirm(h);
  assert.deepEqual(h.signedIn, []);
  assert.match(h.said.at(-1)!.text, /Refused.*expired/);
});

test('live: a build with no block window is refused, not signed', async () => {
  const h = harness({ live: {}, build: { lastValidBlockHeight: undefined } });
  await closeAndConfirm(h);
  assert.deepEqual(h.signedIn, []);
  assert.match(h.said.at(-1)!.text, /Refused.*block/);
});

test('live with no signer loaded refuses instead of sending', async () => {
  const h = harness({ live: {} });
  delete (h.d as any).send;
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 0);
  assert.match(h.said.at(-1)!.text, /Refused.*no signer/);
});

// Review 18 Dec (MEDIUM): after a close that is still unconfirmed, a new Close for the same position
// could build and send a second one. It is refused until the first is known.
test('live: while a close is unconfirmed, the same position cannot be closed again', async () => {
  const h = harness({ live: { outcomes: [{ status: 'pending' }] } });
  await closeAndConfirm(h);
  const builds = h.calls.length;
  await onTap({ kind: 'close', value: position }, h.d);
  assert.equal(h.calls.length, builds, 'read and built nothing');
  assert.match(h.said.at(-1)!.text, /still unconfirmed.*solscan\.io\/tx\/sig-0/s);
});

// Review 18 Dec (MEDIUM): an error after the close was handed over must never say "nothing was sent".
test('live: an error after sending says it may have been sent, with the link', async () => {
  const h = harness({ live: {} });
  const realRecord = h.d.record;
  h.d.record = (e) => { if (e.result === 'landed') throw new Error('disk full'); realRecord(e); };
  await closeAndConfirm(h);
  const last = h.said.at(-1)!.text;
  assert.match(last, /may have been sent/);
  assert.match(last, /solscan\.io\/tx\/sig-0/);
  assert.doesNotMatch(last, /Nothing was sent/);
});

// Review 18 Dec (MEDIUM): a block window far longer than Solana's (about 150 blocks) is not believed.
test('live: a block window that is too long is refused, not signed', async () => {
  const h = harness({ live: { height: 900 }, build: { lastValidBlockHeight: 900 + 400 } });
  await closeAndConfirm(h);
  assert.deepEqual(h.signedIn, []);
  assert.match(h.said.at(-1)!.text, /Refused.*block window/);
});

test("live: the network's error is shown, not only logged", async () => {
  const h = harness({ live: { sendThrows: true, outcomes: [{ status: 'failed', reason: 'expired' }] } });
  await closeAndConfirm(h);
  assert.match(h.said.at(-1)!.text, /The network said: Transaction simulation failed/);
});

// Our own code sends the parts of a wide close one after another (23 Dec 2026), where LP Agent sent them as
// one bundle. So part of it can land without the rest, and the message must say so.
const three = () => ({ txs: [closeTx(), closeTx(), closeTx()] });
const last = (h: ReturnType<typeof harness>) => h.said.at(-1)!.text;

test('live: a close in parts sends each only after the one before it landed', async () => {
  const h = harness({ live: {}, build: three() });
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 3);
  assert.equal(h.outcomeAsked.length, 3);
  assert.match(last(h), /^Closed KIBO/);
});

test('live: when a later part fails, the rest is not sent and the message says some of it is out', async () => {
  const h = harness({ live: { outcomes: [{ status: 'landed' }, { status: 'failed', reason: 'boom' }] }, build: three() });
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 2);
  assert.match(last(h), /part 2 of 3\) did not go through: boom.*before it did land/s);
  assert.doesNotMatch(last(h), /Nothing was sent/);
});

test('live: a /stop between parts stops the rest and says it is part closed', async () => {
  const h = harness({ live: {}, build: three() });
  let stopped = false;
  h.d.isStopped = () => stopped;
  const real = h.d.send!.outcome;
  h.d.send!.outcome = async (s, b) => { stopped = true; return real(s, b); };
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 1);
  assert.match(last(h), /only part closed: 1 of 3.*\/stop.*Restart the bot/s);
});

// From Guy's own trader (29 Aug 2026): a close landed, moved nothing, and was booked as closed with 3.3 SOL
// still in it. Landed is not closed until the position is gone from the chain.
test('live: a close that landed but left the position open never says Closed', async () => {
  const h = harness({ live: { gone: false } });
  await closeAndConfirm(h);
  assert.doesNotMatch(last(h), /^Closed/);
  assert.match(last(h), /landed, but the position still shows on the chain/);
});

test('a position that is gone from the chain is not previewed', async () => {
  const h = harness({ est: null });
  await onTap({ kind: 'close', value: position }, h.d);
  assert.match(last(h), /isn't open/);
  assert.equal(h.said[0].buttons, undefined);
});

// Review 23 Dec: five ways a message or a lock could be wrong, each replayed by the reviewer first.
test('live: a /stop that lands while the block height is read stops the send', async () => {
  const h = harness({ live: {} });
  let stopped = false;
  h.d.isStopped = () => stopped;
  h.d.send!.blockHeight = async () => { stopped = true; return 900; };
  await closeAndConfirm(h);
  assert.deepEqual(h.sent, []);
  assert.match(last(h), /Buttons are off/);
});

test('live: tapping a used button never says nothing was sent', async () => {
  const h = harness({ live: {} });
  await onTap({ kind: 'close', value: position }, h.d);
  const [yes, no] = ['Confirm', 'Cancel'].map((t) => h.said[0].buttons!.find((b) => b.text === t)!.data);
  await onTap(parseTap(yes)!, h.d);
  await onTap(parseTap(no)!, h.d);
  assert.doesNotMatch(last(h), /othing was sent|sent nothing/);
  assert.match(last(h), /already used/);
});

test('live: an older Confirm cannot send a second close while the first is unconfirmed', async () => {
  const h = harness({ live: { outcomes: [{ status: 'pending' }] } });
  await onTap({ kind: 'close', value: position }, h.d);
  const older = h.said.at(-1)!.buttons!.find((b) => b.text === 'Confirm')!.data;
  await closeAndConfirm(h);
  await onTap(parseTap(older)!, h.d);
  assert.equal(h.sent.length, 1);
  assert.match(last(h), /still unconfirmed/);
});

test('live: an error between parts says what landed, links it, and does not lock the position', async () => {
  const h = harness({ live: {}, build: three() });
  let reads = 0;
  h.d.send!.blockHeight = async () => { if (++reads > 1) throw new Error('fetch failed'); return 900; };
  await closeAndConfirm(h);
  assert.equal(h.sent.length, 1);
  assert.match(last(h), /only part closed: 1 of 3.*fetch failed.*sig-0/s);
  assert.equal(h.d.unconfirmed.size, 0);
  assert.equal(h.records.at(-1)?.result, 'part closed');
});

test('live: a new Close while one is running is not previewed', async () => {
  const h = harness({ live: {} });
  const real = h.d.send!.outcome;
  h.d.send!.outcome = async (s, b) => { await onTap({ kind: 'close', value: position }, h.d); return real(s, b); };
  await closeAndConfirm(h);
  assert.ok(h.said.some((m) => /already being closed/.test(m.text)));
  assert.equal(h.said.filter((m) => m.buttons).length, 1);
});

test('live: after /stop, a tap never claims an earlier close was not sent', async () => {
  const h = harness({ live: {} });
  let stopped = false;
  h.d.isStopped = () => stopped;
  await closeAndConfirm(h);
  stopped = true;
  await onTap({ kind: 'close', value: position }, h.d);
  assert.match(last(h), /this tap sent nothing.*already sent can still land/i);
});

test('live: cancelling one preview while another is being sent says it does not stop it', async () => {
  const h = harness({ live: {} });
  await onTap({ kind: 'close', value: position }, h.d);
  const no = h.said.at(-1)!.buttons!.find((b) => b.text === 'Cancel')!.data;
  const real = h.d.send!.outcome;
  h.d.send!.outcome = async (s, b) => { await onTap(parseTap(no)!, h.d); return real(s, b); };
  await closeAndConfirm(h);
  const cancel = h.said.find((m) => /^Cancelled/.test(m.text))!.text;
  assert.match(cancel, /doesn't stop it/);
  assert.doesNotMatch(cancel, /Nothing was sent/);
});

test('live: when the log cannot be written between parts, the message still says what landed', async () => {
  const h = harness({ live: {}, build: three() });
  const real = h.d.record;
  let landed = false;
  h.d.record = (e) => { if (landed) throw new Error('disk full'); real(e); if (e.result === 'landed') landed = true; };
  await closeAndConfirm(h);
  assert.match(last(h), /only part closed: 1 of 3.*disk full/s);
});

test('live: an error after signing is written to the log', async () => {
  const h = harness({ live: {} });
  h.d.send!.outcome = async () => { throw new Error('boom'); };
  await closeAndConfirm(h);
  assert.equal(h.records.at(-1)?.result, 'error after signing');
});
