// What happens when you tap. Close on a card shows a preview with Confirm and Cancel; Confirm builds
// the close with Meteora's library (close-build, no swap), reads every instruction (txcheck), simulates
// it and checks where the money goes (simcheck). In dry run it stops there and tells you what it would
// have done. Everything outside (Telegram, the chain, the log file) comes in through Deps, so the tests
// can run the whole flow with fakes.
import { Confirmations, type Tap } from './buttons';
import { checkCloseTx, MAX_PRIORITY_LAMPORTS, MAX_TXS_PER_CLOSE } from './txcheck';
import { SOL_MINT, type BuiltClose, type Estimate } from './close-build';
import type { SimResult } from './simcheck';
import type { Outcome } from './sender';

// A built close is good until its block window closes (about a minute). With less than
// this many blocks left (about 10 s) it is refused, so it isn't signed only to expire on the way.
export const MIN_BLOCKS_LEFT = 25;
// Solana gives a blockhash about 150 blocks. A window much longer than that is not believed.
export const MAX_BLOCK_WINDOW = 300;

export type Button = { text: string; data: string };
export type Deps = {
  wallet: string;
  dryRun: boolean;
  confirmations: Confirmations;
  pairName(positionId: string): string; // only a label: whether it's open is read from the chain
  readClose(positionId: string): Promise<Estimate | null>; // null: the position is gone
  buildClose(positionId: string): Promise<BuiltClose>;
  simulate(base64: string): Promise<SimResult>;
  say(text: string, buttons?: Button[]): Promise<void>;
  record(entry: Record<string, unknown>): void;
  now(): number;
  isStopped(): boolean; // /stop: every button off until the bot restarts
  // Positions whose sent close is still unconfirmed, with its Solscan link. No second close of them
  // until the bot restarts (review 18 Dec): the first may still land.
  unconfirmed: Map<string, string>;
  // Only when DRY_RUN=false: signs with the bot wallet, reads the chain. Never present in dry run.
  send?: {
    sign(base64: string): string;
    signatureOf(signedBase64: string): string;
    blockHeight(): Promise<number>;
    broadcast(signedBase64: string): Promise<void>;
    outcome(signature: string, lastValidBlockHeight: number): Promise<Outcome>;
    gone(positionId: string): Promise<boolean>;
  };
};

// Positions with a Confirm running right now. Only one close of a position at a time.
const inFlight = new Set<string>();


const STOPPED = 'Buttons are off (/stop). Nothing was sent. Restart the bot to turn them back on.';
const STOPPED_TAP = 'Buttons are off (/stop), so this tap sent nothing. A close that was already sent can still land. Restart the bot to turn the buttons back on.';

const shortMint = (m: string) => (m === SOL_MINT ? 'SOL' : `${m.slice(0, 4)}…${m.slice(-4)}`);
// "PIPE" rather than "7s9M…y9i5", when the pair is X/SOL and X is the only other token the pool holds.
const nameOf = (mint: string, pairName: string, poolMints: string[]) => {
  const name = /^(\S.*)\/SOL$/.exec(pairName)?.[1] ?? /^SOL\/(\S.*)$/.exec(pairName)?.[1];
  const others = poolMints.filter((m) => m !== SOL_MINT);
  return name && others.length === 1 && others[0] === mint ? name : shortMint(mint);
};
const fmt = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: n < 1 ? 6 : 4 });

export async function onTap(tap: Tap, d: Deps): Promise<void> {
  if (d.isStopped()) {
    d.record({ action: tap.kind, result: 'stopped' });
    return d.say(STOPPED_TAP);
  }
  if (tap.kind === 'close') return preview(tap.value, d);
  const taken = d.confirmations.take(tap.value, d.now());
  if (taken.status !== 'ok') {
    d.record({ action: tap.kind, result: taken.status });
    const why = { expired: 'That button has expired (2 minutes).', used: 'That button was already used.', unknown: 'That button is from before the bot restarted.' }[taken.status];
    if (taken.status === 'used') return d.say(`${why} If you tapped Confirm, that close is still going or already has its result here: this tap changes nothing.`);
    return d.say(`${why} This tap sent nothing. Tap Close on the card again to start over.`);
  }
  if (tap.kind === 'cancel') {
    d.record({ action: 'cancel', position: taken.pending.positionId });
    return d.say(inFlight.has(taken.pending.positionId) || d.unconfirmed.has(taken.pending.positionId)
      ? `Cancelled this one. Another close of ${taken.pending.pairName} was already confirmed, and cancelling doesn't stop it.`
      : `Cancelled. Nothing was sent for ${taken.pending.pairName}.`);
  }
  const { positionId, pairName } = taken.pending;
  if (inFlight.has(positionId)) {
    d.record({ action: 'confirm', position: positionId, result: 'already in progress' });
    return d.say(`${pairName} is already being closed. Nothing more was sent.`);
  }
  if (d.unconfirmed.has(positionId)) return stillUnconfirmed(positionId, 'confirm', d);
  inFlight.add(positionId);
  try {
    return await confirm(positionId, pairName, taken.pending.decimals ?? {}, d);
  } finally {
    inFlight.delete(positionId);
  }
}

function stillUnconfirmed(positionId: string, action: string, d: Deps): Promise<void> {
  d.record({ action, position: positionId, result: 'refused: last close still unconfirmed' });
  return d.say(`The last close of this position is still unconfirmed, so another one won't be sent. Check it here:\n${d.unconfirmed.get(positionId)}\nIf it never landed, restart the bot and tap Close again.`);
}

async function preview(positionId: string, d: Deps): Promise<void> {
  if (d.unconfirmed.has(positionId)) return stillUnconfirmed(positionId, 'close', d);
  const p = { pairName: d.pairName(positionId) };
  if (inFlight.has(positionId)) {
    d.record({ action: 'close', position: positionId, result: 'already in progress' });
    return d.say(`${p.pairName} is already being closed. Wait for its result.`);
  }
  const est = await d.readClose(positionId);
  if (!est) {
    d.record({ action: 'close', position: positionId, result: 'not open' });
    return d.say("That position isn't open any more. This tap sent nothing.");
  }
  const decimals = Object.fromEntries(est.receive.map((r) => [r.mint, r.decimals]));
  const token = d.confirmations.create({ positionId, pairName: p.pairName, decimals }, d.now());
  const gets = est.receive.map((r) => `${fmt(r.amount)} ${nameOf(r.mint, p.pairName, Object.keys(decimals))}`).join(' + ') || 'nothing: the position is empty';
  const worth = est.valueSol != null && est.receive.length ? `, about ${fmt(est.valueSol)} SOL in all` : '';
  d.record({ action: 'preview', position: positionId, estimateSol: est.valueSol });
  await d.say(
    [
      `Close ${p.pairName}?`,
      `At the price now you'd get ${gets}${worth}, plus ${fmt(est.rentSol)} SOL of rent back. No swap: you get the token back and sell it yourself.`,
      'Nothing happens until you tap Confirm. It works once, for 2 minutes.',
      d.dryRun ? 'DRY RUN is on: it will build and check everything, then send nothing.' : 'LIVE: Confirm checks it, then signs and sends it from the bot wallet.',
    ].filter(Boolean).join('\n'),
    [
      { text: 'Confirm', data: `y:${token}` },
      { text: 'Cancel', data: `n:${token}` },
    ],
  );
}

async function confirm(positionId: string, pairName: string, decimals: Record<string, number>, d: Deps): Promise<void> {
  const refuse = async (reason: string) => {
    d.record({ action: 'confirm', position: positionId, result: 'refused', reason });
    await d.say(`Refused to sign the close for ${pairName}: ${reason}. Nothing was sent.`);
  };
  const { txs, lastValidBlockHeight } = await d.buildClose(positionId);
  if (!txs.length) return refuse('there was no close to build');
  if (txs.length > MAX_TXS_PER_CLOSE) return refuse(`the position is too wide. It takes ${txs.length} transactions, and this bot sends at most ${MAX_TXS_PER_CLOSE}. Close it on Meteora`);

  const lines: string[] = [];
  let sol = 0;
  let value = 0;
  let priority = 0;
  const tokens = new Map<string, bigint>();
  for (const [i, b64] of txs.entries()) {
    const c = checkCloseTx(b64, { wallet: d.wallet, positionId });
    if ('reason' in c) return refuse(`transaction ${i + 1}: ${c.reason}`);
    const s = await d.simulate(b64);
    if ('reason' in s) return refuse(`transaction ${i + 1}: ${s.reason}`);
    lines.push(...c.steps);
    priority += c.priorityLamports;
    sol += s.solChangeLamports;
    value += s.walletValueLamports;
    for (const t of s.tokens) tokens.set(t.mint, (tokens.get(t.mint) ?? 0n) + t.change);
  }
  // The caps are for the whole close, not each transaction (review 27 Nov).
  if (priority > MAX_PRIORITY_LAMPORTS) return refuse(`the priority fees add up to ${priority / 1e9} SOL, over the ${MAX_PRIORITY_LAMPORTS / 1e9} SOL cap`);
  const maxLoss = MAX_PRIORITY_LAMPORTS + 5_000 * MAX_TXS_PER_CLOSE;
  if (value < -maxLoss) return refuse(`the bot wallet loses ${-value / 1e9} SOL across the close, more than fees explain`);
  const got = [`${sol >= 0 ? '+' : ''}${fmt(sol / 1e9)} SOL`, ...[...tokens].map(([m, raw]) => (m in decimals ? `+${fmt(Number(raw) / 10 ** decimals[m])} ${nameOf(m, pairName, Object.keys(decimals))}` : `+${raw.toString()} (raw units) ${shortMint(m)}`))].join(', ');

  // Checked again at the end: a /stop that came in while this was being checked wins.
  if (d.isStopped()) {
    d.record({ action: 'confirm', position: positionId, result: 'stopped' });
    return d.say(STOPPED);
  }
  if (d.dryRun) {
    d.record({ action: 'confirm', position: positionId, result: 'dry run passed', simulated: got });
    const counted = [...new Set(lines)].map((l) => { const n = lines.filter((x) => x === l).length; return n > 1 ? `${l} (x${n})` : l; });
    return d.say([`DRY RUN for ${pairName}: every check passed, nothing was sent.`, `Simulated: ${got}.${txs.length > 1 ? ` It goes out as ${txs.length} transactions, one after another; the rent comes back with the last.` : ''}`, 'What it would sign:', ...counted.map((l) => `• ${l}`)].join('\n'));
  }
  return send(positionId, pairName, txs, lastValidBlockHeight, got, d, refuse);
}

// Each transaction is sent once, and the next only after the one before it has landed. Whatever the
// sending call says, the chain decides the result, and one that failed is never sent again: tap Close
// for a new one, built and checked from scratch.
async function send(positionId: string, pairName: string, txs: string[], lastValid: number, got: string, d: Deps, refuse: (r: string) => Promise<void>): Promise<void> {
  if (!d.send) return refuse('sending is on but no signer is loaded');
  if (!Number.isInteger(lastValid)) return refuse("it came with no block window, so the bot can't tell when it expires");
  const height = await d.send.blockHeight();
  if (height > lastValid - MIN_BLOCKS_LEFT) return refuse('it expired before it could be sent. Tap Close for a fresh one');
  if (lastValid - height > MAX_BLOCK_WINDOW) return refuse(`its block window is ${lastValid - height} blocks, longer than Solana allows, so it can't be trusted`);
  let signed: string[];
  try {
    signed = txs.map((t) => d.send!.sign(t));
  } catch (e) {
    return refuse((e as Error).message);
  }
  const signatures = signed.map((t) => d.send!.signatureOf(t));
  const linkTo = (i: number) => `https://solscan.io/tx/${signatures[i]}`;
  let at = 0; // the transaction being sent
  let handedOver = false; // whether that one has been handed to the network
  const note = (entry: Record<string, unknown>) => {
    try {
      d.record({ action: 'confirm', position: positionId, ...entry });
    } catch {
      // the log itself may be what failed: the message still has to go out
    }
  };
  const partClosed = (why: string) => {
    note({ result: 'part closed', signatures: signatures.slice(0, at), reason: why });
    return d.say(`${pairName} is only part closed: ${at} of ${signed.length} transactions landed, then ${why}. ${d.isStopped() ? 'Restart the bot, then tap' : 'Tap'} Close to take out the rest.\n${linkTo(at - 1)}`);
  };
  // From here on the close may be on its way: no error may say "nothing was sent".
  try {
    for (; at < signed.length; at++) {
      const part = signed.length > 1 ? ` (part ${at + 1} of ${signed.length})` : '';
      const rest = at > 0 ? ` The ${at === 1 ? 'part' : 'parts'} before it did land, so some of the position is already out.` : '';
      handedOver = false;
      const expired = at > 0 && (await d.send.blockHeight()) > lastValid - MIN_BLOCKS_LEFT;
      // Checked last, right before sending: once /stop has been answered, nothing more goes out.
      if (d.isStopped() || expired) {
        if (at === 0) {
          d.record({ action: 'confirm', position: positionId, result: 'stopped' });
          return await d.say(STOPPED);
        }
        return await partClosed(d.isStopped() ? 'you sent /stop' : 'the rest expired before it could be sent');
      }
      d.record({ action: 'confirm', position: positionId, result: 'sending', signature: signatures[at], expected: got });
      let sendError: string | undefined;
      handedOver = true;
      try {
        await d.send.broadcast(signed[at]);
      } catch (e) {
        sendError = (e as Error).message; // it may still have landed: read the chain either way
      }
      const out = await d.send.outcome(signatures[at], lastValid);
      if (out.status === 'pending') d.unconfirmed.set(positionId, linkTo(at));
      d.record({ action: 'confirm', position: positionId, result: out.status, signature: signatures[at], ...('reason' in out ? { reason: out.reason } : {}), ...(sendError ? { sendError } : {}) });
      const said = sendError ? `\nThe network said: ${sendError}` : '';
      if (out.status === 'failed') return await d.say(`The close of ${pairName}${part} did not go through: ${out.reason}.${rest}${said}\nIt will not be sent again. Tap Close for a fresh one if it's still open.\n${linkTo(at)}`);
      if (out.status === 'pending') return await d.say(`The close of ${pairName}${part} is not confirmed yet.${rest} It will not be sent again. Check it here:\n${linkTo(at)}${said}`);
    }
    // Landed is not the same as closed: look at the chain for the position itself.
    const link = linkTo(signed.length - 1);
    const gone = await d.send.gone(positionId).catch(() => null);
    if (gone) return await d.say(`Closed ${pairName}. Expected back (simulated): ${got}.\n${link}`);
    d.record({ action: 'confirm', position: positionId, result: gone === false ? 'landed but still open' : 'landed, position not re-read' });
    return await d.say(`The close of ${pairName} landed, but ${gone === false ? 'the position still shows on the chain' : "the bot couldn't check that the position is gone"}. Look at it on Meteora before you tap Close again.\n${link}`);
  } catch (e) {
    const reason = (e as Error).message;
    if (!handedOver && at > 0) return await partClosed(`something went wrong (${reason})`).catch(() => {});
    const link = linkTo(Math.min(at, signatures.length - 1));
    d.unconfirmed.set(positionId, link);
    note({ result: 'error after signing', reason, signatures });
    await d.say(`Something went wrong after the close of ${pairName} was signed (${reason}). It may have been sent. It will not be sent again. Check it here:\n${link}`).catch(() => {});
  }
}
