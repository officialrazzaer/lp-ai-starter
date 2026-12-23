// The buttons. A card's Close button only starts things: it shows a preview. The Confirm button on
// that preview is the one that acts, and it works once, within 2 minutes. Taps carry short data:
//   c:<position address>   Close tapped on a card
//   y:<token>              Confirm on a preview
//   n:<token>              Cancel on a preview
// Tokens live in memory only, so restarting the bot kills every open Confirm. That is on purpose.
import crypto from 'node:crypto';

export const CONFIRM_TTL_MS = 2 * 60_000;

export type Pending = { positionId: string; pairName: string; decimals?: Record<string, number> };
type Entry = Pending & { createdAt: number };
export type Take = { status: 'ok'; pending: Pending } | { status: 'expired' | 'used' | 'unknown' };

export class Confirmations {
  private open = new Map<string, Entry>();
  private spent = new Set<string>();

  create(p: Pending, now = Date.now()): string {
    // Forget previews nobody confirmed: past their 2 minutes they can only ever answer "expired".
    for (const [t, e] of this.open) if (now - e.createdAt > CONFIRM_TTL_MS) this.open.delete(t);
    if (this.spent.size > 1000) this.spent.clear();
    const token = crypto.randomBytes(16).toString('hex');
    this.open.set(token, { ...p, createdAt: now });
    return token;
  }

  size(): number {
    return this.open.size;
  }

  /** Spends the token whatever happens next, before any await, so a double tap finds it used. */
  take(token: string, now = Date.now()): Take {
    if (this.spent.has(token)) return { status: 'used' };
    const e = this.open.get(token);
    if (!e) return { status: 'unknown' };
    this.open.delete(token);
    this.spent.add(token);
    if (now - e.createdAt > CONFIRM_TTL_MS) return { status: 'expired' };
    const { createdAt: _created, ...pending } = e;
    return { status: 'ok', pending };
  }
}

export type Tap = { kind: 'close' | 'confirm' | 'cancel'; value: string };

export function parseTap(data: string | undefined): Tap | null {
  const m = /^([cyn]):(.+)$/.exec(data ?? '');
  if (!m) return null;
  const [, k, v] = m;
  if (k === 'c') return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v) ? { kind: 'close', value: v } : null;
  if (!/^[0-9a-f]{32}$/.test(v)) return null;
  return { kind: k === 'y' ? 'confirm' : 'cancel', value: v };
}
