// Telegram alerts for open Meteora LP positions, read from the LP Agent API.
// Cards for open positions carry a Close button: it previews, and only Confirm acts. With DRY_RUN on
// (the default) Confirm builds, checks and simulates the close and sends nothing; no key is read.
// With DRY_RUN=false it asks the bot wallet password once at start, then Confirm signs and sends.
//
//   npm run alerts        run the checker (polls every 60 s, answers /status and /help, and taps)
//   npm run alerts:test   send one TEST card of each alert type, then exit
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { Connection } from '@solana/web3.js';
import { Confirmations, parseTap } from './buttons';
import { onTap, type Button, type Deps } from './close-flow';
import { simulateAndCheck } from './simcheck';
import { buildClose, positionGone, readClose } from './close-build';
import { broadcast, loadSigner, signatureOf, waitForOutcome } from './sender';
import { askHidden } from './make-wallet';
import { renderCard, fmtNum, fmtSigned, fmtTime, type Position } from './lp-card';
import { diff, type Alert, type State } from './alert-rules';
import { envTooOpen, fromOwner, parseOwnerId, senderId, sendersSeen, withOwnerInEnv } from './owner';

const ROOT = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');
const STATE_FILE = path.join(ROOT, 'output', 'alerts-state.json');
const LP_BASE = 'https://api.lpagent.io/open-api/v1';
const POLL_MS = 60_000;
const MIN_LP_GAP_MS = 13_000; // never more than ~4 LP Agent calls a minute (Basic key allows 5)

const LP_KEY = process.env.LP_AGENT_API_KEY ?? '';
const WALLET = (process.env.MY_WALLET ?? '').trim();
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
// The one person the bot answers, set on purpose (see ensureOwner). In a private chat the chat id is the user id.
let OWNER_ID = parseOwnerId(process.env.TELEGRAM_USER_ID);
const PROFIT_PCT = Number(process.env.PROFIT_ALERT_PCT) || 10;
// Dry run unless switched off on purpose: only DRY_RUN=false in .env sends for real.
const DRY_RUN = (process.env.DRY_RUN ?? '').trim().toLowerCase() !== 'false';
const HELIUS_KEY = process.env.HELIUS_API_KEY ?? '';
const RPC_URL = HELIUS_KEY ? `https://mainnet.helius-rpc.com/?api-key=${HELIUS_KEY}` : 'https://api.mainnet-beta.solana.com';
const ACTIONS_LOG = path.join(ROOT, 'output', 'actions.log');

// ---------- logging (never print secrets) ----------

function redact(s: string): string {
  let out = s;
  for (const secret of [LP_KEY, BOT_TOKEN, HELIUS_KEY, process.env.BOT_PRIVATE_KEY ?? '']) if (secret) out = out.split(secret).join('<redacted>');
  return out;
}
function log(...args: unknown[]): void {
  const text = args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log(`[${new Date().toISOString()}] ${redact(text)}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- state ----------

function loadState(): State {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as State;
  } catch {
    return { initialized: false, telegramOffset: 0, positions: {} };
  }
}
function saveState(s: State): void {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

// ---------- LP Agent ----------

let lastLpCall = 0;
// Reserve the next LP Agent slot BEFORE waiting, so a tap and the poll can't both take the same one.
async function lpSlot(): Promise<void> {
  const at = Math.max(Date.now(), lastLpCall + MIN_LP_GAP_MS);
  lastLpCall = at;
  if (at > Date.now()) await sleep(at - Date.now());
}
let firstCallChecked = false;

async function lpGetOpen(): Promise<Position[]> {
  const url = `${LP_BASE}/lp-positions/open?owner=${encodeURIComponent(WALLET)}`;
  for (let attempt = 0; ; attempt++) {
    await lpSlot();
    let status = 0;
    try {
      const res = await fetch(url, { headers: { 'x-api-key': LP_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      status = res.status;
      if (res.ok) {
        const body: any = await res.json();
        const rows = extractRows(body);
        if (!rows) throw new Error(`unexpected response shape: ${JSON.stringify(body).slice(0, 300)}`);
        if (!firstCallChecked && rows.length) checkFields(rows[0]);
        firstCallChecked = firstCallChecked || rows.length > 0;
        return rows.map(normalise);
      }
      const text = (await res.text()).slice(0, 200);
      if (status !== 429 && status < 500) throw new FatalHttp(`LP Agent HTTP ${status}: ${text}`);
      log(`LP Agent HTTP ${status}, will retry: ${text}`);
    } catch (e) {
      if (e instanceof FatalHttp) throw e;
      log(`LP Agent request failed (${status || 'network'}):`, e);
    }
    const backoff = Math.min(15_000 * 2 ** attempt, 300_000);
    log(`Retrying LP Agent in ${Math.round(backoff / 1000)} s (attempt ${attempt + 1})`);
    await sleep(backoff);
  }
}
class FatalHttp extends Error {}

function extractRows(body: any): any[] | null {
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.data?.data)) return body.data.data;
  if (Array.isArray(body)) return body;
  return null;
}

const EXPECTED = [
  'id', 'pairName', 'inRange', 'currentValue', 'valueNative', 'inputNative', 'pnl.valueNative', 'pnl.percentNative',
  'pnl.value', 'pnl.percent', 'unCollectedFeeNative', 'collectedFeeNative', 'range', 'priceRange', 'strategyType',
  'createdAt', 'updatedAt', 'value',
];
function getPath(o: any, p: string): any {
  return p.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o);
}
function checkFields(raw: any): void {
  log('First position, raw JSON from LP Agent:\n' + JSON.stringify(raw, null, 2));
  const missing = EXPECTED.filter((f) => getPath(raw, f) === undefined);
  log(missing.length ? `Fields missing from LP Agent response: ${missing.join(', ')}` : 'All expected fields are present.');
}

const num = (v: any): number => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : NaN;
};
const time = (v: any): number | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const asNum = Number(v);
  if (Number.isFinite(asNum)) return asNum < 1e12 ? asNum * 1000 : asNum;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
const triple = (v: any): [number, number, number] | null =>
  Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((x) => Number.isFinite(num(x)))
    ? [num(v[0]), num(v[1]), num(v[2])]
    : null;

function normalise(r: any): Position {
  return {
    id: String(r.id ?? r.position ?? r.tokenId ?? ''),
    pairName: String(r.pairName ?? r.pair ?? 'Unknown pair'),
    inRange: typeof r.inRange === 'boolean' ? r.inRange : null,
    // `value` = valueNative x SOL price and is what pnl.value uses; `currentValue` disagreed with it in live data.
    valueUsd: Number.isFinite(num(r.value)) ? num(r.value) : num(r.currentValue),
    valueSol: num(r.valueNative),
    inputSol: num(r.inputNative),
    pnlSol: num(r.pnl?.valueNative),
    pnlPctSol: num(r.pnl?.percentNative),
    pnlUsd: num(r.pnl?.value),
    pnlPctUsd: num(r.pnl?.percent),
    feesUncollectedSol: num(r.unCollectedFeeNative),
    feesCollectedSol: num(r.collectedFeeNative),
    bins: triple(r.range),
    prices: triple(r.priceRange),
    strategy: String(r.strategyType ?? ''),
    createdAt: time(r.createdAt),
    updatedAt: time(r.updatedAt),
    fetchedAt: Date.now(),
  };
}

// ---------- Telegram ----------

const TG = () => `https://api.telegram.org/bot${BOT_TOKEN}`;

async function tg(method: string, body: Record<string, unknown> | FormData, timeoutMs = 30_000): Promise<any> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const isForm = body instanceof FormData;
      const res = await fetch(`${TG()}/${method}`, {
        method: 'POST',
        headers: isForm ? undefined : { 'content-type': 'application/json' },
        body: isForm ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const json: any = await res.json().catch(() => ({}));
      if (json.ok) return json.result;
      if (res.status === 429 || res.status >= 500) {
        const wait = (json.parameters?.retry_after ?? 2 ** attempt * 2) * 1000;
        log(`Telegram ${method} HTTP ${res.status}, retrying in ${Math.round(wait / 1000)} s`);
        await sleep(wait);
        continue;
      }
      throw new Error(`Telegram ${method} failed: HTTP ${res.status} ${json.description ?? ''}`);
    } catch (e: any) {
      if (String(e?.message).startsWith('Telegram ')) throw e;
      const wait = Math.min(2 ** attempt * 2000, 60_000);
      log(`Telegram ${method} network error, retrying in ${wait / 1000} s:`, e);
      await sleep(wait);
    }
  }
  throw new Error(`Telegram ${method} failed after retries`);
}

async function sendText(text: string): Promise<void> {
  await tg('sendMessage', { chat_id: OWNER_ID, text, disable_web_page_preview: true });
}

const keyboard = (buttons: Button[]) => ({ inline_keyboard: [buttons.map((b) => ({ text: b.text, callback_data: b.data }))] });

async function sendCard(p: Position, title: string, caption: string, extra: { test?: boolean; closed?: boolean; closeButton?: boolean } = {}): Promise<void> {
  const png = renderCard(p, { title, test: extra.test, closed: extra.closed });
  const form = new FormData();
  form.append('chat_id', String(OWNER_ID));
  form.append('caption', caption.slice(0, 1000));
  if (extra.closeButton && !extra.closed && !extra.test) form.append('reply_markup', JSON.stringify(keyboard([{ text: 'Close', data: `c:${p.id}` }])));
  form.append('photo', new Blob([png], { type: 'image/png' }), `${p.id.slice(0, 8) || 'card'}.png`);
  await tg('sendPhoto', form, 60_000);
}

function captionFor(kind: string, p: Position, test = false): string {
  const range = p.inRange == null ? 'range ?' : p.inRange ? 'in range' : 'OUT of range';
  return `${test ? 'TEST · ' : ''}${kind}: ${p.pairName} · ${range} · ${fmtNum(p.valueSol)} SOL · PnL ${fmtSigned(p.pnlSol)} SOL (${fmtSigned(p.pnlPctSol, 2)}%) · changed ${fmtTime(p.updatedAt)}, checked ${fmtTime(p.fetchedAt)}`;
}

// ---------- step 1: who the bot answers ----------

// Never "whoever messaged last": the owner is chosen once, by you, at the terminal. Until then the
// bot answers nobody (ticket 01, 27 Nov 2026).
async function ensureOwner(): Promise<boolean> {
  if (OWNER_ID) return true;
  if (process.env.TELEGRAM_USER_ID) {
    console.log('\nTELEGRAM_USER_ID in .env is not a Telegram user id (digits only). Fix it, or delete the line and run this again.\n');
    return false;
  }
  const seen = sendersSeen(await tg('getUpdates', { timeout: 0, allowed_updates: ['message'] }));
  if (!seen.length) {
    console.log('\nNo private message to the bot yet. Open your new bot in Telegram, send it "hi", then run this again.\n');
    return false;
  }
  if (seen.length > 1) {
    console.log('\nMore than one person has messaged this bot:');
    for (const s of seen) console.log(`  ${s.id}  ${s.name}`);
    console.log('Add yours to .env as TELEGRAM_USER_ID=<id>, then run this again. If you don\'t know them all, make a new bot.\n');
    return false;
  }
  const [me] = seen;
  if (!process.stdin.isTTY) {
    console.log(`\nThe bot was messaged by ${me.name}, id ${me.id}. Run this in a terminal to confirm it's you, or add TELEGRAM_USER_ID=${me.id} to .env yourself.\n`);
    return false;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`\nThe bot was messaged by ${me.name}, id ${me.id}. Is that you? It will answer only this person. [y/N] `)).trim();
  rl.close();
  if (!/^y(es)?$/i.test(answer)) {
    console.log('Not saved. Send "hi" to the bot from your own Telegram, then run this again.\n');
    return false;
  }
  OWNER_ID = me.id;
  const tmp = `${ENV_FILE}.tmp`; // swap a whole new file in, so a crash can't half-write the keys
  fs.writeFileSync(tmp, withOwnerInEnv(fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '', OWNER_ID), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, ENV_FILE);
  log('Saved TELEGRAM_USER_ID to .env');
  return true;
}

// ---------- alert messages (what triggers an alert is in alert-rules.ts) ----------

function summaryText(positions: Position[]): string {
  const lines = positions.map(
    (p) =>
      `• ${p.pairName}: ${p.inRange == null ? 'range ?' : p.inRange ? 'in range' : 'OUT of range'}, ${fmtNum(p.valueSol)} SOL, PnL ${fmtSigned(p.pnlSol)} SOL (${fmtSigned(p.pnlPctSol, 2)}%), changed ${fmtTime(p.updatedAt)}`,
  );
  return [
    `LP alerts started for ${WALLET.slice(0, 4)}…${WALLET.slice(-4)}`,
    `${positions.length} open position${positions.length === 1 ? '' : 's'}. Profit alert at +${PROFIT_PCT}% PnL in SOL.`,
    ...lines,
    '',
    'Send /status for a card per position, /help for commands.',
  ].join('\n');
}

let latest: { at: number; positions: Position[] } | null = null;

async function pollOnce(state: State): Promise<void> {
  const positions = (await lpGetOpen()).filter((p) => p.id);
  latest = { at: Date.now(), positions };
  const firstRun = !state.initialized;
  const alerts = diff(state, positions, { profitPct: PROFIT_PCT });
  if (firstRun) {
    state.initialized = true;
    saveState(state);
    await sendText(summaryText(positions));
    log(`First run: summary sent for ${positions.length} positions`);
    return;
  }
  saveState(state); // save before sending so a crash mid-send never repeats alerts
  for (const a of alerts) {
    log(`Alert: ${a.kind} ${a.p.pairName} ${a.p.id}`);
    try {
      await sendCard(a.p, a.title, captionFor(a.kind, a.p), { closed: a.closed, closeButton: true });
    } catch (e) {
      log('Card failed, sending text instead:', e);
      await sendText(captionFor(a.kind, a.p)).catch((e2) => log('Text alert failed too:', e2));
    }
  }
  log(`Poll ok: ${positions.length} open, ${alerts.length} alert(s)`);
}

async function pollLoop(state: State): Promise<never> {
  for (;;) {
    const started = Date.now();
    try {
      await pollOnce(state);
    } catch (e) {
      log('Poll failed (will try again next minute):', e);
    }
    await sleep(Math.max(1000, POLL_MS - (Date.now() - started)));
  }
}

// ---------- commands ----------

const STOP_TEXT = 'Stopped. Every button is off and nothing will be sent until you restart the bot. Alerts keep coming.';

const HELP = [
  'LP alerts commands:',
  '/status  a card for every open position',
  '/stop  turn every button off until the bot restarts',
  '/help  this list',
  '',
  `Alerts: out of range, back in range, PnL in SOL passing +${PROFIT_PCT}%, new position, closed position. Checked every 60 s.`,
].join('\n');

async function handleStatus(): Promise<void> {
  // Reuse the last poll if it is under a minute old, to stay inside the LP Agent rate limit.
  const positions = latest && Date.now() - latest.at < POLL_MS ? latest.positions : (await lpGetOpen()).filter((p) => p.id);
  if (!positions.length) return sendText('No open positions right now.');
  for (const p of positions) await sendCard(p, 'STATUS', captionFor('Status', p), { closeButton: true });
}

// ---------- taps ----------

let stopped = false; // set by /stop, cleared only by a restart
const conn = new Connection(RPC_URL, 'confirmed');
const tapDeps: Deps = {
  wallet: WALLET,
  dryRun: DRY_RUN,
  confirmations: new Confirmations(),
  // Only a label. Whether it's open, and what it holds, is read from the chain, so a tap works while LP Agent is down.
  pairName: (id) => latest?.positions.find((p) => p.id === id)?.pairName ?? `${id.slice(0, 4)}…${id.slice(-4)}`,
  readClose: (id) => readClose(conn, id, WALLET),
  buildClose: (id) => buildClose(conn, id, WALLET),
  simulate: (b64) => simulateAndCheck(conn, b64, WALLET),
  say: async (text, buttons) => {
    await tg('sendMessage', { chat_id: OWNER_ID, text: redact(text), disable_web_page_preview: true, ...(buttons ? { reply_markup: keyboard(buttons) } : {}) });
  },
  record: (entry) => {
    fs.mkdirSync(path.dirname(ACTIONS_LOG), { recursive: true });
    fs.appendFileSync(ACTIONS_LOG, redact(JSON.stringify({ at: new Date().toISOString(), ...entry })) + '\n');
  },
  now: () => Date.now(),
  isStopped: () => stopped,
  unconfirmed: new Map(),
};

async function handleTap(q: { id: string; data?: string; message?: { message_id?: number } }): Promise<void> {
  await tg('answerCallbackQuery', { callback_query_id: q.id }).catch((e) => log('answerCallbackQuery failed:', e));
  const tap = parseTap(q.data);
  if (!tap) {
    tapDeps.record({ action: 'tap', result: 'ignored: unknown data' });
    return log('Ignored a tap with unknown data');
  }
  log(`Tap ${tap.kind}`);
  // A preview's buttons go once either is pressed, so the message can't be pressed again.
  if (tap.kind !== 'close' && q.message?.message_id) {
    await tg('editMessageReplyMarkup', { chat_id: OWNER_ID, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  }
  try {
    await onTap(tap, tapDeps);
  } catch (e) {
    log(`Tap ${tap.kind} failed:`, e);
    try {
      tapDeps.record({ action: tap.kind, result: 'error', reason: redact(String((e as Error).message ?? e)) });
    } catch (e2) {
      log('Could not write the actions log:', e2);
    }
    await sendText(`Sorry, that failed: ${redact(String((e as Error).message ?? e))}. Nothing was sent.`).catch(() => {});
  }
}

async function commandLoop(state: State): Promise<never> {
  for (;;) {
    try {
      const updates: any[] = await tg('getUpdates', { offset: state.telegramOffset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, 65_000);
      for (const u of updates) {
        state.telegramOffset = u.update_id + 1;
        saveState(state);
        if (!fromOwner(u, OWNER_ID)) {
          log(`Ignored an update from ${senderId(u)}: not the owner in a private chat`);
          continue;
        }
        if (u.callback_query) {
          // Not awaited: a Confirm takes a while, and /stop must not queue behind it.
          void handleTap(u.callback_query);
          continue;
        }
        const m = u.message;
        if (!m?.text) continue;
        const cmd = m.text.trim().split(/[\s@]/)[0].toLowerCase();
        log(`Command ${cmd}`);
        if (cmd === '/stop') {
          stopped = true; // before anything awaits: no tap or command can get past this line after it
          tapDeps.record({ action: 'stop' });
        }
        // Not awaited, like taps: a slow /status must not hold up the /stop behind it.
        void (async () => {
          try {
            if (cmd === '/stop') await sendText(STOP_TEXT);
            else if (cmd === '/status') await handleStatus();
            else if (cmd === '/help' || cmd === '/start') await sendText(HELP);
          } catch (e) {
            log(`Command ${cmd} failed:`, e);
            await sendText(`Sorry, ${cmd} failed: ${redact(String((e as Error).message ?? e))}`).catch(() => {});
          }
        })();
      }
    } catch (e) {
      log('getUpdates failed, retrying in 10 s:', e);
      await sleep(10_000);
    }
  }
}

// ---------- test mode ----------

async function runTest(): Promise<void> {
  const positions = (await lpGetOpen()).filter((p) => p.id);
  if (!positions.length) {
    await sendText('TEST · LP alerts: no open positions to draw cards from.');
    log('No open positions, sent a text note only.');
    return;
  }
  const pick = (f: (p: Position) => boolean) => positions.find(f) ?? positions[0];
  const cases: Alert[] = [
    { kind: 'Out of range', title: 'WENT OUT OF RANGE', p: pick((p) => p.inRange === false) },
    { kind: 'Back in range', title: 'BACK IN RANGE', p: pick((p) => p.inRange === true) },
    { kind: `PnL above ${PROFIT_PCT}% (SOL)`, title: `PNL PASSED +${PROFIT_PCT}% IN SOL`, p: pick((p) => p.pnlPctSol >= PROFIT_PCT) },
    { kind: 'New position', title: 'NEW POSITION', p: [...positions].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0] },
    { kind: 'Closed', title: 'POSITION CLOSED', p: positions[positions.length - 1], closed: true },
  ];
  await sendText(`TEST · ${summaryText(positions)}`);
  for (const c of cases) {
    await sendCard(c.p, c.title, captionFor(c.kind, c.p, true), { test: true, closed: c.closed });
    log(`Sent TEST card: ${c.kind} using ${c.p.pairName} (${c.p.id})`);
  }
}

// ---------- sending for real (DRY_RUN=false only) ----------

// The password is asked once at start; the key it opens stays inside the signer, in memory only.
async function loadSending(): Promise<void> {
  const stored = (process.env.BOT_KEY_ENCRYPTED ?? '').trim();
  if (!stored) {
    console.log('DRY_RUN=false but there is no BOT_KEY_ENCRYPTED in .env. Run  npm run make-wallet  first.');
    process.exit(1);
  }
  if (!process.stdin.isTTY) {
    console.log('DRY_RUN=false needs the bot wallet password, so start it in a terminal.');
    process.exit(1);
  }
  console.log('\nLIVE: Confirm will sign and send closes from the bot wallet.');
  let signer;
  try {
    signer = loadSigner(stored, await askHidden('Bot wallet password: '), WALLET);
  } catch (e) {
    console.log(`\n${(e as Error).message}\n`);
    process.exit(1);
  }
  tapDeps.send = {
    sign: signer.sign,
    signatureOf,
    blockHeight: () => conn.getBlockHeight('confirmed'),
    broadcast: (signed) => broadcast(conn, signed),
    outcome: (sig, lastValid) => waitForOutcome(conn, [sig], lastValid),
    gone: (id) => positionGone(conn, id),
  };
}

// ---------- main ----------

async function main(): Promise<void> {
  const missing = [
    ['LP_AGENT_API_KEY', LP_KEY],
    ['MY_WALLET', WALLET],
    ['TELEGRAM_BOT_TOKEN', BOT_TOKEN],
  ].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.log(`Missing in .env: ${missing.join(', ')}`);
    process.exit(1);
  }
  if (fs.existsSync(ENV_FILE) && envTooOpen(fs.statSync(ENV_FILE).mode)) {
    console.log('\nWARNING: other users on this computer can read .env, which holds your keys. Fix it with:  chmod 600 .env\n');
  }
  if (!(await ensureOwner())) process.exit(0);
  if (!DRY_RUN && !process.argv.includes('--test')) await loadSending();

  if (process.argv.includes('--test')) {
    await runTest();
    return;
  }

  process.on('unhandledRejection', (e) => log('Unhandled rejection:', e as Error));
  process.on('uncaughtException', (e) => log('Uncaught exception:', e));
  const state = loadState();
  log(`LP alerts running for ${WALLET.slice(0, 4)}…${WALLET.slice(-4)}, profit alert at +${PROFIT_PCT}% SOL PnL, ${DRY_RUN ? 'DRY RUN (sends nothing)' : 'LIVE (Confirm sends)'}`);
  await Promise.all([pollLoop(state), commandLoop(state)]);
}

main().catch((e) => {
  log('Fatal:', e);
  process.exit(1);
});
