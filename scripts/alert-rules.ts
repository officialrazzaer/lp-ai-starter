// What triggers an alert. This is the file to change when you want different alerts: each poll (once a
// minute) calls diff() with your open positions, and every alert it returns becomes a Telegram card.
// Nothing in here can touch the wallet. Tests: tests/alert-rules.test.ts.
import type { Position } from './lp-card';

export type PosState = {
  pairName: string;
  inRange: boolean | null;
  profitAlerted: boolean;
  misses: number;
  last: Position;
};
export type State = { initialized: boolean; telegramOffset: number; positions: Record<string, PosState> };
export type Alert = { kind: string; title: string; p: Position; closed?: boolean };
export type Rules = { profitPct: number };

const CLOSE_AFTER_MISSES = 2; // a position must be missing twice in a row before we call it closed
const REARM_GAP = 2; // profit alert re-arms after PnL drops this many points below the threshold

/** Compare this poll with the last one, update the state, and return the alerts to send. */
export function diff(state: State, positions: Position[], rules: Rules): Alert[] {
  const { profitPct } = rules;
  const alerts: Alert[] = [];
  const seen = new Set<string>();
  for (const p of positions) {
    seen.add(p.id);
    const prev = state.positions[p.id];
    const above = Number.isFinite(p.pnlPctSol) && p.pnlPctSol >= profitPct;
    if (!prev) {
      if (state.initialized) alerts.push({ kind: 'New position', title: 'NEW POSITION', p });
      state.positions[p.id] = { pairName: p.pairName, inRange: p.inRange, profitAlerted: above, misses: 0, last: p };
      continue;
    }
    if (prev.inRange === true && p.inRange === false) alerts.push({ kind: 'Out of range', title: 'WENT OUT OF RANGE', p });
    if (prev.inRange === false && p.inRange === true) alerts.push({ kind: 'Back in range', title: 'BACK IN RANGE', p });
    if (!prev.profitAlerted && above) {
      alerts.push({ kind: `PnL above ${profitPct}% (SOL)`, title: `PNL PASSED +${profitPct}% IN SOL`, p });
      prev.profitAlerted = true;
    } else if (prev.profitAlerted && Number.isFinite(p.pnlPctSol) && p.pnlPctSol <= profitPct - REARM_GAP) {
      prev.profitAlerted = false; // re-arm, no message
    }
    if (p.inRange != null) prev.inRange = p.inRange;
    prev.pairName = p.pairName;
    prev.misses = 0;
    prev.last = p;
  }
  for (const [id, prev] of Object.entries(state.positions)) {
    if (seen.has(id)) continue;
    prev.misses += 1;
    if (prev.misses >= CLOSE_AFTER_MISSES) {
      alerts.push({ kind: 'Closed', title: 'POSITION CLOSED', p: prev.last, closed: true });
      delete state.positions[id];
    }
  }
  return alerts;
}
