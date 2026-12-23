// The free way to hold the bot's key (27 Nov 2026, Guy: "we just need to suggest a free way, a paid
// way, but the best for each"). The key is stored encrypted under a password you type, so malware
// or anyone who copies .env gets nothing they can use. Node's own crypto only: scrypt + AES-256-GCM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { decryptKey, encryptKey, passwordProblem } from '../scripts/keyvault';

const FAST = { N: 2 ** 12 }; // a cheap setting so the tests run fast; real wallets use the default

test('the key comes back with the right password', () => {
  const k = Keypair.generate();
  const blob = encryptKey(k.secretKey, 'correct horse battery', FAST);
  assert.deepEqual(Buffer.from(decryptKey(blob, 'correct horse battery')), Buffer.from(k.secretKey));
});

test('the stored text does not contain the key in any form', () => {
  const k = Keypair.generate();
  const blob = encryptKey(k.secretKey, 'correct horse battery', FAST);
  assert.ok(!blob.includes(Buffer.from(k.secretKey).toString('base64')));
  assert.ok(!blob.includes(Buffer.from(k.secretKey).toString('hex')));
});

test('a wrong password is refused, plainly', () => {
  const blob = encryptKey(Keypair.generate().secretKey, 'correct horse battery', FAST);
  assert.throws(() => decryptKey(blob, 'wrong horse battery'), /wrong password/);
});

test('a changed file is refused, not decrypted into a different key', () => {
  const blob = encryptKey(Keypair.generate().secretKey, 'correct horse battery', FAST);
  const parsed = JSON.parse(Buffer.from(blob, 'base64').toString());
  parsed.ct = Buffer.from(Buffer.from(parsed.ct, 'base64').map((b: number, i: number) => (i === 0 ? b ^ 1 : b))).toString('base64');
  assert.throws(() => decryptKey(Buffer.from(JSON.stringify(parsed)).toString('base64'), 'correct horse battery'), /wrong password|changed/);
});

test('real wallets use a slow setting, so guessing passwords is expensive', () => {
  const blob = encryptKey(Keypair.generate().secretKey, 'correct horse battery');
  assert.ok(JSON.parse(Buffer.from(blob, 'base64').toString()).N >= 2 ** 17);
});

test('short passwords are refused', () => {
  assert.match(passwordProblem('short') ?? '', /12/);
  assert.equal(passwordProblem('a long enough passphrase'), null);
});
