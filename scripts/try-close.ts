// Try the Close button from the terminal, in dry run, on one of MY_WALLET's open positions. It runs the
// same flow as the Telegram bot (preview, Confirm, build, read every instruction, simulate) and prints
// what the bot would say. It can never send: dry run is fixed here and no key is ever loaded.
//
//   npm run try-close                the first open position
//   npm run try-close -- <position>  that position
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Connection } from '@solana/web3.js';
import { Confirmations, parseTap } from './buttons';
import { buildClose, readClose } from './close-build';
import { onTap, type Button, type Deps } from './close-flow';
import { simulateAndCheck } from './simcheck';

const LP_KEY = process.env.LP_AGENT_API_KEY ?? '';
const WALLET = (process.env.MY_WALLET ?? '').trim();
const HELIUS_KEY = process.env.HELIUS_API_KEY ?? '';
const RPC_URL = HELIUS_KEY ? `https://mainnet.helius-rpc.com/?api-key=${HELIUS_KEY}` : 'https://api.mainnet-beta.solana.com';
const redact = (s: string) => [LP_KEY, HELIUS_KEY].filter(Boolean).reduce((out, k) => out.split(k).join('<redacted>'), s);

async function openPositions(): Promise<{ id: string; pairName: string }[]> {
  const url = `https://api.lpagent.io/open-api/v1/lp-positions/open?owner=${encodeURIComponent(WALLET)}`;
  const ask = () => fetch(url, { headers: { 'x-api-key': LP_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  let res = await ask();
  for (let i = 0; res.status === 429 && i < 4; i++) {
    console.log('LP Agent allows a few calls a minute. Waiting 30 s, then asking again...');
    await new Promise((r) => setTimeout(r, 30_000));
    res = await ask();
  }
  if (!res.ok) throw new Error(`LP Agent HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body: any = await res.json();
  const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body?.data?.data) ? body.data.data : null;
  if (!rows) throw new Error('LP Agent returned an unexpected shape for open positions');
  return rows.filter((r: any) => r.id).map((r: any) => ({ id: String(r.id), pairName: String(r.pairName ?? r.id) }));
}

function print(text: string, buttons?: Button[]): void {
  console.log(`\n${text.split('\n').map((l) => `  ${l}`).join('\n')}`);
  if (buttons?.length) console.log(`  ${buttons.map((b) => `[ ${b.text} ]`).join('  ')}`);
}

async function main(): Promise<void> {
  const missing = [['LP_AGENT_API_KEY', LP_KEY], ['MY_WALLET', WALLET]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.log(`Missing in .env: ${missing.join(', ')}`);
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const positions = await openPositions();
  const pick = args.find((a) => !a.startsWith('--'));
  const p = pick ? positions.find((x) => x.id === pick) : positions[0];
  if (!p) {
    console.log(pick ? `${pick} is not open in MY_WALLET.` : 'MY_WALLET has no open positions to try a close on.');
    process.exit(1);
  }

  const conn = new Connection(RPC_URL, 'confirmed');
  const said: { text: string; buttons?: Button[] }[] = [];
  const d: Deps = {
    wallet: WALLET,
    dryRun: true, // fixed: this script never sends
    confirmations: new Confirmations(),
    pairName: () => p.pairName,
    readClose: (id) => readClose(conn, id, WALLET),
    buildClose: (id) => buildClose(conn, id, WALLET),
    simulate: (b64) => simulateAndCheck(conn, b64, WALLET),
    say: async (text, buttons) => {
      said.push({ text, buttons });
      print(text, buttons);
    },
    record: (entry) => {
      // the same log the bot writes, marked as a terminal try
      const file = path.resolve(__dirname, '..', 'output', 'actions.log');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), via: 'try-close', ...entry }) + '\n');
    },
    now: () => Date.now(),
    isStopped: () => false,
    unconfirmed: new Map(),
  };
  console.log(`\nYou tap Close on ${p.pairName}:`);
  await onTap({ kind: 'close', value: p.id }, d);
  const confirm = said.at(-1)?.buttons?.find((b) => b.text === 'Confirm');
  if (!confirm) return;
  console.log('\nYou tap Confirm:');
  await onTap(parseTap(confirm.data)!, d);
}

main().catch((e) => {
  console.log(`\nFailed: ${redact(String((e as Error).message ?? e))}. Nothing was sent.`);
  process.exit(1);
});
