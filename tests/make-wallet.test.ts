// The bot makes its own wallet (27 Nov 2026, Guy: "the bot makes the wallet doesn't it, isn't that
// safest"). The key is made on this machine and only ever written to .env ENCRYPTED under your
// password (Guy, same day: "a free way, a paid way, but the best for each"): never typed, pasted,
// shown or sent anywhere. Only the address is printed. A wallet that already has a key is never
// replaced, because replacing a funded key loses the money in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { addBotWallet, base58 } from '../scripts/make-wallet';

test('base58 matches Solana addresses', () => {
  for (let i = 0; i < 20; i++) {
    const k = Keypair.generate();
    assert.equal(base58(k.publicKey.toBytes()), k.publicKey.toBase58());
  }
  assert.equal(base58(new Uint8Array(32)), '11111111111111111111111111111111');
});

test('a new wallet goes into .env encrypted, never as a readable key, and the old watched wallet is kept as a comment', () => {
  const k = Keypair.generate();
  const out = addBotWallet('LP_AGENT_API_KEY=x\nMY_WALLET=OldAddr111\n', k.publicKey.toBase58(), 'ENCRYPTEDBLOB');
  assert.ok(out.ok);
  if (!out.ok) return;
  assert.match(out.env, new RegExp(`^MY_WALLET=${k.publicKey.toBase58()}$`, 'm'));
  assert.match(out.env, /^BOT_KEY_ENCRYPTED=ENCRYPTEDBLOB$/m);
  assert.ok(!out.env.includes(base58(k.secretKey)));
  assert.doesNotMatch(out.env, /BOT_PRIVATE_KEY/);
  assert.match(out.env, /^# MY_WALLET before the bot wallet: OldAddr111$/m);
  assert.match(out.env, /^LP_AGENT_API_KEY=x$/m);
});

test('a .env that already has a bot key, readable or encrypted, is never touched', () => {
  assert.equal(addBotWallet('BOT_PRIVATE_KEY=abc\nMY_WALLET=W\n', 'A', 'B').ok, false);
  assert.equal(addBotWallet('BOT_KEY_ENCRYPTED=abc\nMY_WALLET=W\n', 'A', 'B').ok, false);
});

test('an empty .env gets the wallet too', () => {
  const out = addBotWallet('', 'Addr', 'Blob');
  assert.ok(out.ok && out.env.endsWith('\n') && out.env.includes('MY_WALLET=Addr'));
});
