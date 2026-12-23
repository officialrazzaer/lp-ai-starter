// The bot answers one person, chosen on purpose (ticket 01, 27 Nov 2026).
// Before this, the bot made whoever messaged it LAST its owner (ensureChatId) and checked only
// the chat, never who sent the message. Harmless while it only read positions; once a tap can
// close a position, a stranger who finds the bot, or anyone in a group with it, must get nothing.
// Guy, 27 Nov: "dont want anyone making a vulnerable tool".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envTooOpen, fromOwner, parseOwnerId, sendersSeen, withOwnerInEnv } from '../scripts/owner';

const OWNER = '111';
const msg = (fromId: number, chatType = 'private', chatId = fromId) => ({
  update_id: 1,
  message: { text: '/status', from: { id: fromId, first_name: 'A' }, chat: { id: chatId, type: chatType } },
});
const tap = (fromId: number, chatType = 'private') => ({
  update_id: 2,
  callback_query: { id: 'q', data: 'x', from: { id: fromId }, message: { chat: { id: fromId, type: chatType } } },
});

test('the owner in a private chat is heard', () => {
  assert.equal(fromOwner(msg(111), OWNER), true);
  assert.equal(fromOwner(tap(111), OWNER), true);
});

test('a stranger is ignored, message or button', () => {
  assert.equal(fromOwner(msg(222), OWNER), false);
  assert.equal(fromOwner(tap(222), OWNER), false);
});

test('in a group, even the owner is ignored, because others there can see and press the buttons', () => {
  assert.equal(fromOwner(msg(111, 'group', -500), OWNER), false);
  assert.equal(fromOwner(msg(111, 'supergroup', -500), OWNER), false);
  assert.equal(fromOwner(tap(111, 'group'), OWNER), false);
});

test('a stranger posting in a chat whose id matches the owner is still ignored: the sender decides', () => {
  assert.equal(fromOwner(msg(222, 'private', 111), OWNER), false);
});

test('no owner set means nobody is heard', () => {
  assert.equal(fromOwner(msg(111), ''), false);
  assert.equal(fromOwner(msg(111), null), false);
});

test('updates with no sender are ignored', () => {
  assert.equal(fromOwner({ update_id: 3 }, OWNER), false);
  assert.equal(fromOwner({ update_id: 4, message: { text: 'hi', chat: { id: 111, type: 'private' } } }, OWNER), false);
});

test('an owner id is digits only', () => {
  assert.equal(parseOwnerId(' 111 '), '111');
  assert.equal(parseOwnerId(''), null);
  assert.equal(parseOwnerId('abc'), null);
  assert.equal(parseOwnerId('-500'), null); // a group id, never a person
  assert.equal(parseOwnerId('12 34'), null);
  assert.equal(parseOwnerId('0111'), null); // Telegram never sends a leading zero, so this could never match
  assert.equal(parseOwnerId('0'), null);
});

test('the setup step lists each private sender once', () => {
  const seen = sendersSeen([msg(111), msg(222), msg(111), msg(333, 'group', -9), { update_id: 9 }]);
  assert.deepEqual(seen.map((s) => s.id), ['111', '222']);
});

test('a sender name cannot carry terminal control characters into the setup question', () => {
  const evil = { update_id: 5, message: { text: 'hi', from: { id: 444, first_name: 'Guy\u001b[2K\rYes', username: 'a\u0007b' }, chat: { id: 444, type: 'private' } } };
  const [s] = sendersSeen([evil]);
  assert.equal(s.name, 'Guy[2KYes (@ab)');
});

test('saving the owner replaces the old learned chat id and keeps every other line', () => {
  const before = 'LP_AGENT_API_KEY=k\nTELEGRAM_CHAT_ID=999\nMY_WALLET=w\n';
  assert.equal(withOwnerInEnv(before, '111'), 'LP_AGENT_API_KEY=k\nMY_WALLET=w\nTELEGRAM_USER_ID=111\n');
  assert.equal(withOwnerInEnv('A=1\nTELEGRAM_USER_ID=5\nB=2', '111'), 'A=1\nTELEGRAM_USER_ID=111\nB=2');
  assert.equal(withOwnerInEnv('', '111'), 'TELEGRAM_USER_ID=111\n');
  assert.equal(withOwnerInEnv('A=1', '111'), 'A=1\nTELEGRAM_USER_ID=111\n');
});

// The key file is yours alone (ticket 05, 27 Nov 2026): the bot warns at start when other users on
// the machine can read .env, and make-wallet writes it that way.
test('.env readable by anyone but you is flagged', () => {
  assert.equal(envTooOpen(0o100600), false);
  assert.equal(envTooOpen(0o100644), true);
  assert.equal(envTooOpen(0o100640), true);
  assert.equal(envTooOpen(0o100700), false);
});
