// Renders one position as a PNG card (SVG drawn by hand, rasterised with resvg).
import { Resvg } from '@resvg/resvg-js';

export type Position = {
  id: string;
  pairName: string;
  inRange: boolean | null;
  valueUsd: number; // USD, from `value` (falls back to currentValue)
  valueSol: number; // valueNative
  inputSol: number; // inputNative
  pnlSol: number; // pnl.valueNative
  pnlPctSol: number; // pnl.percentNative, in percent (5 = 5%)
  pnlUsd: number; // pnl.value
  pnlPctUsd: number; // pnl.percent
  feesUncollectedSol: number;
  feesCollectedSol: number;
  bins: [number, number, number] | null; // [lower, upper, active]
  prices: [number, number, number] | null; // [low, high, current]
  strategy: string;
  createdAt: number | null; // ms
  updatedAt: number | null; // ms, LP Agent updatedAt (last change to the position, not a revaluation)
  fetchedAt: number; // ms, when this checker read it
};

export type CardOptions = {
  title: string; // e.g. "OUT OF RANGE", "NEW POSITION"
  test?: boolean;
  closed?: boolean;
};

const C = {
  bg: '#0b0f17',
  panel: '#141b27',
  line: '#253045',
  text: '#f1f5f9',
  dim: '#8b98ad',
  green: '#22c55e',
  red: '#ef4444',
  cyan: '#22d3ee',
  purple: '#a855f7',
  amber: '#f59e0b',
};

const FONT = "Helvetica Neue, Helvetica, Arial, sans-serif";

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function fmtNum(n: number, digits = 3): string {
  if (!Number.isFinite(n)) return 'n/a';
  return n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtSigned(n: number, digits = 3): string {
  if (!Number.isFinite(n)) return 'n/a';
  return (n >= 0 ? '+' : '-') + fmtNum(Math.abs(n), digits);
}

export function fmtPrice(n: number): string {
  if (!Number.isFinite(n)) return 'n/a';
  const a = Math.abs(n);
  if (a === 0) return '0';
  if (a >= 1000) return n.toLocaleString('en-GB', { maximumFractionDigits: 0 });
  if (a >= 1) return n.toLocaleString('en-GB', { maximumFractionDigits: 3 });
  // Small prices: 4 significant digits in plain decimals, e.g. 0.00007287
  const decimals = Math.min(14, 3 - Math.floor(Math.log10(a)));
  return n.toFixed(decimals);
}

export function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return 'n/a';
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${mm}m`;
  return `${mm}m`;
}

export function fmtTime(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return 'unknown';
  return new Date(ms).toLocaleString('en-GB', {
    timeZone: 'Europe/London',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function rangeBar(p: Position, y: number): string {
  const x0 = 80;
  const x1 = 1000;
  const w = x1 - x0;
  const h = 34;
  if (!p.prices) {
    return `<text x="${x0}" y="${y + 24}" font-size="30" fill="${C.dim}">Price range not available</text>`;
  }
  const [low, high, cur] = p.prices;
  const span = high - low;
  let t = span > 0 ? (cur - low) / span : 0.5;
  // Outside the range: put the marker just past the end of the bar.
  const outside = t < 0 || t > 1;
  const markerX = t < 0 ? x0 - 34 : t > 1 ? x1 + 34 : x0 + w * t;
  const split = Math.min(Math.max(t, 0), 1) * w;
  const parts: string[] = [];
  // Left of the marker = bins below price = SOL side (cyan). Right = token side (purple).
  if (split > 0) parts.push(`<rect x="${x0}" y="${y}" width="${split}" height="${h}" fill="${C.cyan}"/>`);
  if (split < w) parts.push(`<rect x="${x0 + split}" y="${y}" width="${w - split}" height="${h}" fill="${C.purple}"/>`);
  const markerColor = outside ? C.red : C.text;
  return `
  <clipPath id="barclip"><rect x="${x0}" y="${y}" width="${w}" height="${h}" rx="17"/></clipPath>
  <g clip-path="url(#barclip)">${parts.join('')}</g>
  <line x1="${markerX}" y1="${y - 22}" x2="${markerX}" y2="${y + h + 22}" stroke="${markerColor}" stroke-width="7" stroke-linecap="round"/>
  <polygon points="${markerX - 16},${y - 40} ${markerX + 16},${y - 40} ${markerX},${y - 18}" fill="${markerColor}"/>
  <text x="${x0}" y="${y + h + 52}" font-size="30" fill="${C.dim}">${esc('$' + fmtPrice(low))}</text>
  <text x="${x1}" y="${y + h + 52}" font-size="30" fill="${C.dim}" text-anchor="end">${esc('$' + fmtPrice(high))}</text>
  <text x="540" y="${y + h + 52}" font-size="30" fill="${markerColor}" text-anchor="middle" font-weight="700">now ${esc('$' + fmtPrice(cur))}</text>
  <text x="${x0}" y="${y + h + 92}" font-size="24" fill="${C.cyan}">SOL side</text>
  <text x="${x1}" y="${y + h + 92}" font-size="24" fill="${C.purple}" text-anchor="end">token side</text>`;
}

function statBlock(x: number, y: number, label: string, big: string, small: string, color: string): string {
  return `
  <rect x="${x}" y="${y}" width="450" height="200" rx="24" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
  <text x="${x + 32}" y="${y + 52}" font-size="28" fill="${C.dim}" letter-spacing="1">${esc(label)}</text>
  <text x="${x + 32}" y="${y + 124}" font-size="58" font-weight="700" fill="${color}">${esc(big)}</text>
  <text x="${x + 32}" y="${y + 170}" font-size="30" fill="${C.dim}">${esc(small)}</text>`;
}

export function cardSvg(p: Position, opts: CardOptions, now = Date.now()): string {
  const inRange = p.inRange === true;
  const badgeColor = p.inRange == null ? C.dim : inRange ? C.green : C.red;
  const badgeText = p.inRange == null ? 'RANGE UNKNOWN' : inRange ? 'IN RANGE' : 'OUT OF RANGE';
  const pnlColor = p.pnlSol >= 0 ? C.green : C.red;
  const held = p.createdAt ? fmtDuration(now - p.createdAt) : 'n/a';
  const header = (opts.test ? 'TEST · ' : '') + opts.title + (opts.closed ? ' · last known values' : '');
  const pairSize = p.pairName.length > 18 ? 58 : 76;
  const binsText = p.bins ? `bins ${p.bins[0]} to ${p.bins[1]}, active ${p.bins[2]}` : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1180" viewBox="0 0 1080 1180" font-family="${FONT}">
  <rect width="1080" height="1180" fill="${C.bg}"/>
  ${opts.test ? `<rect x="0" y="0" width="1080" height="14" fill="${C.amber}"/>` : ''}
  <text x="80" y="96" font-size="32" font-weight="700" fill="${opts.test ? C.amber : C.dim}" letter-spacing="3">${esc(header)}</text>
  <text x="80" y="190" font-size="${pairSize}" font-weight="800" fill="${C.text}">${esc(p.pairName)}</text>
  <text x="80" y="240" font-size="28" fill="${C.dim}">${esc([p.strategy, binsText].filter(Boolean).join(' · '))}</text>

  <rect x="80" y="280" width="920" height="120" rx="60" fill="${badgeColor}" fill-opacity="0.16" stroke="${badgeColor}" stroke-width="4"/>
  <circle cx="150" cy="340" r="20" fill="${badgeColor}"/>
  <text x="560" y="363" font-size="64" font-weight="800" fill="${badgeColor}" text-anchor="middle" letter-spacing="2">${badgeText}</text>

  ${rangeBar(p, 500)}

  ${statBlock(80, 680, 'VALUE', `${fmtNum(p.valueSol)} SOL`, `$${fmtNum(p.valueUsd, 2)}`, C.text)}
  ${statBlock(550, 680, 'PNL (SOL)', `${fmtSigned(p.pnlSol)} SOL`, `${fmtSigned(p.pnlPctSol, 2)}%`, pnlColor)}
  ${statBlock(80, 900, 'UNCOLLECTED FEES', `${fmtNum(p.feesUncollectedSol, 4)} SOL`, `claimed ${fmtNum(p.feesCollectedSol, 4)} SOL`, C.cyan)}
  ${statBlock(550, 900, 'OPEN FOR', held, `in ${fmtNum(p.inputSol)} SOL`, C.text)}

  <text x="80" y="1150" font-size="28" fill="${C.dim}">Position changed ${esc(fmtTime(p.updatedAt))} · checked ${esc(fmtTime(p.fetchedAt))}</text>
</svg>`;
}

export function renderCard(p: Position, opts: CardOptions): Buffer {
  const svg = cardSvg(p, opts);
  const resvg = new Resvg(svg, {
    font: { loadSystemFonts: true, defaultFontFamily: 'Helvetica Neue' },
    fitTo: { mode: 'width', value: 1080 },
  });
  return Buffer.from(resvg.render().asPng());
}
