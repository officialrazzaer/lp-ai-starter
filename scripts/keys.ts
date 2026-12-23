// Which keys are set, without showing any of them. Claude is blocked from reading .env, so this is how
// it finds out what's missing. The first time, it also makes .env, bringing the keys across from the
// lp-ai folder of the earlier episodes if it's next to this one. It never prints a value.
//
//   npm run keys            make .env if there isn't one, then say what's set
//   npm run keys -- --open  the same, then open .env in your text editor
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'dotenv';

const NEEDED = ['LP_AGENT_API_KEY', 'HELIUS_API_KEY', 'MY_WALLET'];
const OPTIONAL = ['GMGN_API_KEY', 'TELEGRAM_USER_ID', 'BOT_KEY_ENCRYPTED'];
const nameOf = (line: string) => /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/.exec(line)?.[1];

/** The first .env for this folder: the earlier folder's lines, then whatever the example has that it lacks. */
export function startEnv(example: string, earlier: string | null): string {
  if (earlier === null) return example;
  // DRY_RUN is left behind on purpose: a new folder always starts in dry run.
  const kept = earlier.split('\n').filter((l) => nameOf(l) !== 'DRY_RUN').join('\n').trimEnd();
  const have = new Set(kept.split('\n').map(nameOf));
  const lacking = example.split('\n').filter((l) => nameOf(l) && !have.has(nameOf(l)));
  return `${[kept, ...lacking].join('\n')}\n`;
}

export function keyReport(env: string): string {
  const v = parse(env);
  const row = (k: string, missing: string) => `  ${k.padEnd(20)} ${v[k]?.trim() ? 'set' : missing}`;
  const live = (v.DRY_RUN ?? '').trim().toLowerCase() === 'false';
  return [
    ...NEEDED.map((k) => row(k, 'MISSING')),
    row('TELEGRAM_BOT_TOKEN', 'not set (needed for the Telegram bot)'),
    ...OPTIONAL.map((k) => row(k, 'not set')),
    live ? '  LIVE: Confirm sends for real (DRY_RUN=false)' : '  dry run: Confirm checks the close and sends nothing',
  ].join('\n');
}

function main(): void {
  const root = path.resolve(__dirname, '..');
  const envFile = path.join(root, '.env');
  if (!fs.existsSync(envFile)) {
    const old = path.join(root, '..', 'lp-ai', '.env');
    const earlier = fs.existsSync(old) ? fs.readFileSync(old, 'utf8') : null;
    const text = startEnv(fs.readFileSync(path.join(root, '.env.example'), 'utf8'), earlier);
    fs.writeFileSync(envFile, text, { mode: 0o600, flag: 'wx' }); // wx: never over an existing .env
    console.log(earlier === null ? 'Made .env from .env.example.' : 'Made .env with the keys from your lp-ai folder.');
  }
  console.log(`\nKeys in .env (names only, never the values):\n${keyReport(fs.readFileSync(envFile, 'utf8'))}\n`);
  if (!process.argv.includes('--open')) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', ['-e', envFile]] : process.platform === 'win32' ? ['notepad', [envFile]] : ['xdg-open', [envFile]];
  const r = spawnSync(cmd as string, args as string[], { stdio: 'ignore' });
  console.log(r.status === 0 ? 'Opened .env in your text editor. Save it when you are done.' : `Couldn't open an editor. Open this file yourself: ${envFile}`);
}

if (require.main === module) main();
