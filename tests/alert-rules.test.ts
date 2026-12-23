// The alert rules got their own file (20 Dec 2026, Guy: "prompts where people can easily edit it") so a
// change to the alerts is one file with its own tests. These pin what the bot did before the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diff, type State } from '../scripts/alert-rules';
import type { Position } from '../scripts/lp-card';

const pos = (over: Partial<Position> = {}): Position => ({
  id: 'p1', pairName: 'TEST/SOL', inRange: true, valueUsd: 100, valueSol: 1, inputSol: 1, pnlSol: 0, pnlPctSol: 0, pnlUsd: 0, pnlPctUsd: 0,
  feesUncollectedSol: 0, feesCollectedSol: 0, bins: [0, 10, 5], prices: [1, 2, 1.5], strategy: 'Spot', createdAt: 0, updatedAt: 0, fetchedAt: 0, ...over,
});
const started = (): State => ({ initialized: true, telegramOffset: 0, positions: {} });
const rules = { profitPct: 10 };
const kinds = (s: State, ...ps: Position[]) => diff(s, ps, rules).map((a) => a.kind);

test('a position that appears after the first run is announced once', () => {
  const s = started();
  assert.deepEqual(kinds(s, pos()), ['New position']);
  assert.deepEqual(kinds(s, pos()), []);
});

test('the first run announces nothing, it only remembers', () => {
  assert.deepEqual(kinds({ ...started(), initialized: false }, pos()), []);
});

test('out of range and back in range each alert once, and an unknown range changes nothing', () => {
  const s = started();
  kinds(s, pos());
  assert.deepEqual(kinds(s, pos({ inRange: false })), ['Out of range']);
  assert.deepEqual(kinds(s, pos({ inRange: null })), []);
  assert.deepEqual(kinds(s, pos({ inRange: false })), []);
  assert.deepEqual(kinds(s, pos()), ['Back in range']);
});

test('the profit alert fires once and re-arms only after a 2 point drop', () => {
  const s = started();
  kinds(s, pos());
  assert.deepEqual(kinds(s, pos({ pnlPctSol: 10 })), ['PnL above 10% (SOL)']);
  kinds(s, pos({ pnlPctSol: 9 }));
  assert.deepEqual(kinds(s, pos({ pnlPctSol: 11 })), []);
  kinds(s, pos({ pnlPctSol: 8 }));
  assert.deepEqual(kinds(s, pos({ pnlPctSol: 11 })), ['PnL above 10% (SOL)']);
});

test('a position is called closed only when it is missing twice in a row', () => {
  const s = started();
  kinds(s, pos());
  assert.deepEqual(kinds(s), []);
  kinds(s, pos());
  assert.deepEqual(kinds(s), []);
  assert.deepEqual(kinds(s), ['Closed']);
  assert.deepEqual(kinds(s), []);
});
