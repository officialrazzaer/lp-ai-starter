// The kit is driven from the Claude chat, not by typing commands (20 Dec 2026, Guy: "i never run commands
// like this myself i just ask claude in the main chat"). Claude can't read .env and must never see the
// password, so: `npm run keys` says which keys are set, never what they are, and `npm run window` opens a
// separate window where you type the password yourself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { keyReport, startEnv } from '../scripts/keys';
import { JOBS, macScript, winCommand } from '../scripts/window';

const EXAMPLE = '# notes\nLP_AGENT_API_KEY=\nHELIUS_API_KEY=\n# DRY_RUN=false\nTELEGRAM_BOT_TOKEN=\nMY_WALLET=\n';

test('keys from the earlier lp-ai folder come across, and the lines it lacks are added empty', () => {
  const env = startEnv(EXAMPLE, 'LP_AGENT_API_KEY=abc\nMY_WALLET=W1\nTELEGRAM_CHAT_ID=5\n');
  assert.match(env, /^LP_AGENT_API_KEY=abc$/m);
  assert.match(env, /^MY_WALLET=W1$/m);
  assert.match(env, /^TELEGRAM_BOT_TOKEN=$/m);
  assert.equal(env.match(/^LP_AGENT_API_KEY=/gm)?.length, 1);
  assert.equal(env.match(/^MY_WALLET=/gm)?.length, 1);
});

test('turning on live sending never comes across from another folder: a new folder starts in dry run', () => {
  assert.doesNotMatch(startEnv(EXAMPLE, 'DRY_RUN=false\nMY_WALLET=W1\n'), /^\s*(export\s+)?DRY_RUN/m);
  assert.doesNotMatch(startEnv(EXAMPLE, 'export DRY_RUN = false\n'), /^\s*(export\s+)?DRY_RUN/m);
});

test('with no earlier folder you start from the example', () => {
  assert.equal(startEnv(EXAMPLE, null), EXAMPLE);
});

test('the report names keys and never shows a value', () => {
  const out = keyReport('LP_AGENT_API_KEY=sekret1\nMY_WALLET=sekret2\nTELEGRAM_BOT_TOKEN=\nBOT_KEY_ENCRYPTED=sekret3\nDRY_RUN=false\n');
  assert.doesNotMatch(out, /sekret/);
  assert.match(out, /LP_AGENT_API_KEY\s+set/);
  assert.match(out, /TELEGRAM_BOT_TOKEN\s+not set/);
  assert.match(out, /LIVE/);
  assert.match(keyReport('MY_WALLET=a\n'), /dry run/);
});

test('the window runs only the fixed jobs, in this folder, even when the path has quotes and spaces', () => {
  assert.deepEqual(Object.keys(JOBS).sort(), ['alerts', 'export-key', 'make-wallet']);
  const s = macScript("/Users/a b/it's/lp", 'alerts');
  assert.match(s, /cd '\/Users\/a b\/it'\\''s\/lp' \|\| exit 1/);
  assert.match(s, /npm run alerts/);
  assert.match(winCommand('C:\\a b\\lp', 'make-wallet'), /cd \/d "C:\\a b\\lp" && npm run make-wallet/);
});

test('Claude is locked out of .env, the files that guard the wallet, and the lock itself', () => {
  const deny: string[] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.claude', 'settings.json'), 'utf8')).permissions.deny;
  assert.ok(deny.includes('Read(./.env)'));
  for (const f of ['.env', '.claude/settings.json', ...['txcheck', 'simcheck', 'sender', 'keyvault', 'make-wallet', 'owner', 'buttons', 'close-flow', 'close-build'].map((n) => `scripts/${n}.ts`)]) {
    assert.ok(deny.includes(`Edit(./${f})`), `${f} is not locked`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', f)) || f === '.env', `${f} does not exist`);
  }
});

// 23 Dec 2026: Helius was listed as merely "not set", then the setup check failed on it. A new person must see it here first.
test('the keys list marks every key the setup check needs as missing', () => {
  const report = keyReport('LP_AGENT_API_KEY=\nHELIUS_API_KEY=\nMY_WALLET=\nTELEGRAM_BOT_TOKEN=\n');
  for (const k of ['LP_AGENT_API_KEY', 'HELIUS_API_KEY', 'MY_WALLET']) assert.match(report, new RegExp(`${k} +MISSING`));
  assert.match(report, /TELEGRAM_BOT_TOKEN +not set \(needed for the Telegram bot\)/);
});
