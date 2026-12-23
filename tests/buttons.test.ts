// Every action needs a tap, and a Confirm button works once and dies after 2 minutes
// (ticket 02, 27 Nov 2026). An old message scrolled back to, or a double tap, must never close
// anything twice or close something you agreed to long ago at a different price.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Confirmations, CONFIRM_TTL_MS, parseTap } from '../scripts/buttons';

test('a confirm works once', () => {
  const c = new Confirmations();
  const t = c.create({ positionId: 'P1', pairName: 'A/SOL' }, 0);
  assert.equal(c.take(t, 1_000).status, 'ok');
  assert.equal(c.take(t, 1_001).status, 'used');
});

test('a confirm expires after 2 minutes', () => {
  const c = new Confirmations();
  const t = c.create({ positionId: 'P1', pairName: 'A/SOL' }, 0);
  assert.equal(c.take(t, CONFIRM_TTL_MS + 1).status, 'expired');
  assert.equal(c.take(t, CONFIRM_TTL_MS + 2).status, 'used');
});

test('a token the bot never made is unknown', () => {
  assert.equal(new Confirmations().take('abc', 0).status, 'unknown');
});

test('tokens are unguessable and fit Telegram button data (64 bytes)', () => {
  const c = new Confirmations();
  const a = c.create({ positionId: 'P', pairName: 'x' }, 0);
  const b = c.create({ positionId: 'P', pairName: 'x' }, 0);
  assert.notEqual(a, b);
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.ok(Buffer.byteLength(`y:${a}`) <= 64);
  assert.ok(Buffer.byteLength(`c:${'9'.repeat(44)}`) <= 64);
});

test('button data is read strictly', () => {
  assert.deepEqual(parseTap('c:8P3FDM4gRhJNerxCGPgAtQMFUkhQSErdcrRFdYpMkWwA'), { kind: 'close', value: '8P3FDM4gRhJNerxCGPgAtQMFUkhQSErdcrRFdYpMkWwA' });
  assert.deepEqual(parseTap(`y:${'a'.repeat(32)}`), { kind: 'confirm', value: 'a'.repeat(32) });
  assert.deepEqual(parseTap(`n:${'a'.repeat(32)}`), { kind: 'cancel', value: 'a'.repeat(32) });
  assert.equal(parseTap('c:not a key!'), null);
  assert.equal(parseTap('y:short'), null);
  assert.equal(parseTap('z:anything'), null);
  assert.equal(parseTap(undefined), null);
});

test('old previews are forgotten, so the store does not grow forever', () => {
  const c = new Confirmations();
  for (let i = 0; i < 50; i++) c.create({ positionId: 'P', pairName: 'x' }, 0);
  c.create({ positionId: 'P', pairName: 'x' }, CONFIRM_TTL_MS * 10);
  assert.equal(c.size(), 1);
});
