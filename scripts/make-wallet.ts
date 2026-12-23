// The bot makes its own wallet. A new key is made on this machine, encrypted under a password you
// type (hidden), and only the encrypted form is written to .env (readable by you only). The key is
// never printed, pasted or sent anywhere; this prints the address only. It refuses to run if .env
// already has a bot key, because replacing a funded key loses the money in it.
//
//   npm run make-wallet            make the wallet
//   npm run make-wallet -- --export   show the key ONCE, to import it into Phantom yourself
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Keypair } from '@solana/web3.js';
import { decryptKey, encryptKey, passwordProblem } from './keyvault';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Base58, the way Solana writes keys and addresses (and the way Phantom imports a private key). */
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

export type AddResult = { ok: true; env: string } | { ok: false; reason: string };

/** The .env text with the new bot wallet in it. The wallet it watched before is kept as a comment. */
export function addBotWallet(env: string, address: string, encryptedKey: string): AddResult {
  if (/^(BOT_PRIVATE_KEY|BOT_KEY_ENCRYPTED)=.+$/m.test(env)) {
    return { ok: false, reason: '.env already has a bot key. Not replacing it: that would lose whatever is in that wallet.' };
  }
  let out = env.replace(/^(BOT_PRIVATE_KEY|BOT_KEY_ENCRYPTED)=\s*$\n?/gm, '');
  const old = /^MY_WALLET=(.*)$/m.exec(out)?.[1]?.trim();
  out = out.replace(/^MY_WALLET=.*$\n?/m, '');
  if (out && !out.endsWith('\n')) out += '\n';
  if (old) out += `# MY_WALLET before the bot wallet: ${old}\n`;
  out += `MY_WALLET=${address}\nBOT_KEY_ENCRYPTED=${encryptedKey}\n`;
  return { ok: true, env: out };
}

/** Ask for a password without showing what is typed. */
export function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    out._writeToOutput = (s: string) => {
      if (s.includes(question)) out.output.write(question);
    };
    rl.question(question, (answer: string) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

function writeEnv(envFile: string, text: string): void {
  // Write a new file, then swap it in, so a crash can never leave a half-written .env and lose the key.
  const tmp = `${envFile}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600); // only you can read it
  fs.renameSync(tmp, envFile);
}

async function make(envFile: string): Promise<void> {
  const before = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  if (/^(BOT_PRIVATE_KEY|BOT_KEY_ENCRYPTED)=.+$/m.test(before)) {
    console.log('\n.env already has a bot key. Not replacing it: that would lose whatever is in that wallet.\n');
    process.exit(1);
  }
  console.log('\nChoose a password for the bot wallet. You type it each time the bot starts sending for real.');
  console.log('Nobody can recover it: forget it and the wallet is gone, so write it down somewhere offline.\n');
  const password = await askHidden('Password: ');
  const problem = passwordProblem(password);
  if (problem) {
    console.log(problem);
    process.exit(1);
  }
  if ((await askHidden('Same password again: ')) !== password) {
    console.log("They don't match. Nothing was saved.");
    process.exit(1);
  }
  const k = Keypair.generate();
  const result = addBotWallet(before, k.publicKey.toBase58(), encryptKey(k.secretKey, password));
  if ('reason' in result) {
    console.log(`\n${result.reason}\n`);
    process.exit(1);
  }
  writeEnv(envFile, result.env);
  console.log(`
New bot wallet: ${k.publicKey.toBase58()}

Its key is in .env ENCRYPTED with your password. It was not printed and nothing was sent anywhere.
1. Send a SMALL amount of SOL to the address above. Only what you're happy to lose.
2. To open positions from it in Phantom, run  npm run make-wallet -- --export  once, off camera,
   and import the key it shows (Add account, Import private key).
The alerts now watch this wallet (MY_WALLET). The old one is kept as a comment in .env.
`);
}

async function exportKey(envFile: string): Promise<void> {
  const env = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  const stored = /^BOT_KEY_ENCRYPTED=(.+)$/m.exec(env)?.[1]?.trim();
  if (!stored) {
    console.log('\nNo BOT_KEY_ENCRYPTED in .env. Run  npm run make-wallet  first.\n');
    process.exit(1);
  }
  console.log('\nThis shows the bot key ONCE so you can import it into Phantom. Make sure nobody can see your');
  console.log('screen and you are not recording. Never paste it into Claude, a chat or a website.\n');
  const key = base58(decryptKey(stored, await askHidden('Password: ')));
  console.log(`\n${key}\n\nImport it into Phantom now, then clear this terminal (Cmd+K on a Mac).\n`);
}

if (require.main === module) {
  if (!process.stdin.isTTY) {
    console.log('Run this in a terminal: it asks for a password.');
    process.exit(1);
  }
  const envFile = path.resolve(__dirname, '..', '.env');
  (process.argv.includes('--export') ? exportKey(envFile) : make(envFile)).catch((e) => {
    console.log(`\n${(e as Error).message}\n`);
    process.exit(1);
  });
}
