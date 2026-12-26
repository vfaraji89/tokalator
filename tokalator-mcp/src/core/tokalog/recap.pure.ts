// Copied from tokalator-extension-vs/src/core/tokalog/recap.pure.ts by scripts/sync.mjs. Do not edit.
import type { YearView } from './view.pure.js';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const short = (n: number): string => {
  const d = (x: number, k: number) => x.toFixed(k).replace(/\.0+$/, '');
  return n >= 1e9 ? `${d(n / 1e9, 2)}B` : n >= 1e6 ? `${d(n / 1e6, n >= 1e8 ? 0 : 1)}M` : n >= 1e3 ? `${d(n / 1e3, n >= 1e5 ? 0 : 1)}K` : String(Math.round(n));
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CX = 540, CY = 580, RING = 236, INNER = 256, REACH = 112, LABELS = 420;

const at = (r: number, turn: number): [string, string] => {
  const a = (turn - 0.25) * 2 * Math.PI;
  return [(CX + r * Math.cos(a)).toFixed(1), (CY + r * Math.sin(a)).toFixed(1)];
};
const ray = (r0: number, r1: number, turn: number, color: string, width: number) => {
  const [x1, y1] = at(r0, turn), [x2, y2] = at(r1, turn);
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}"/>`;
};
const date = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`;

const TREE = `<g transform="translate(884 56)">
<path d="M58 0l6.200 12.500 13.800 2-10 9.700 2.400 13.800L58 31.500 45.600 38 48 24.200 38 14.500l13.800-2z" fill="#f5c451"/>
<rect x="50" y="134" width="16" height="22" rx="3" fill="#8a5a3c"/>
<path d="M58 28L88 70H76L102 104H86L114 138H2L30 104H14L40 70H28Z" fill="#2f8f5b" stroke="#2f8f5b" stroke-width="6" stroke-linejoin="round"/>
<path d="M38 74q22 14 42-3M24 112q36 18 68-6" fill="none" stroke="#f2f2f3" stroke-width="3" stroke-linecap="round" opacity=".75"/>
<circle cx="56" cy="58" r="6.500" fill="url(#bead)"/><circle cx="72" cy="92" r="8" fill="url(#bead)"/><circle cx="42" cy="96" r="7" fill="url(#bead)"/><circle cx="58" cy="124" r="8" fill="url(#bead)"/><circle cx="90" cy="126" r="7" fill="url(#bead)"/><circle cx="26" cy="127" r="7" fill="url(#bead)"/>
</g>`;

/** The year in one 1080 by 1350 SVG: a ray per day, a ring of months, and the highlights. No project names, so it is safe to share. */
export function recapSvg(y: YearView, fontFaces = ''): string {
  const n = y.days.length;
  const maxDay = Math.max(1, ...y.days.map(d => d.tokens));
  const maxMonth = Math.max(1, ...y.months.map(m => m.tokens));
  const inStreak = (day: string) => !!y.streak && y.streak.days > 1 && day >= y.streak.from && day <= y.streak.to;
  const rays = y.days.map((d, i) => {
    const turn = (i + 0.5) / n;
    if (!d.tokens) return ray(INNER, INNER + 4, turn, d.recorded ? '#6b6b70' : '#3a3a3e', 3);
    return ray(INNER, INNER + 8 + d.tokens / maxDay * (REACH - 8), turn, inStreak(d.day) ? '#e0301e' : '#f2f2f3', 3.4);
  }).join('');
  const peak = y.busiest ? at(INNER + REACH + 14, (y.days.findIndex(d => d.day === y.busiest!.day) + 0.5) / n) : null;
  const months = y.months.map((m, i) => {
    const first = y.days.findIndex(d => d.day.startsWith(m.month));
    const count = y.days.filter(d => d.day.startsWith(m.month)).length;
    const [x0, y0] = at(RING, (first + 0.8) / n), [x1, y1] = at(RING, (first + count - 0.8) / n), [lx, ly] = at(LABELS, (first + count / 2) / n);
    const fill = m.tokens > 0 ? `stroke="#f2f2f3" stroke-opacity="${(0.25 + 0.75 * m.tokens / maxMonth).toFixed(2)}"` : 'stroke="#3a3a3e"';
    return `<path d="M${x0} ${y0}A${RING} ${RING} 0 0 1 ${x1} ${y1}" fill="none" ${fill} stroke-width="14"/><text x="${lx}" y="${(Number(ly) + 8).toFixed(1)}" text-anchor="middle" class="m">${MONTHS[i]}</text>`;
  }).join('');
  const s = y.stats;
  const cells: ([string, string, string?] | null)[] = [
    y.streak && [`${y.streak.days} day${y.streak.days === 1 ? '' : 's'}`, 'longest streak', y.streak.days > 1 ? 'bar' : undefined],
    y.busiest && [date(y.busiest.day), `busiest, ${short(y.busiest.tokens)}`, 'bead'],
    y.activeDays ? [String(y.activeDays), y.activeDays === 1 ? 'active day' : 'active days'] : null,
    y.topModel && [y.topModel.family, `${Math.round(y.topModel.share * 100)}% of tokens`],
    s.cacheHit === null ? null : [`${(s.cacheHit * 100).toFixed(1)}%`, 'cache hit'],
    [short(s.tools), 'tool calls'],
    [short(s.sessions), s.sessions === 1 ? 'session' : 'sessions'],
    [String(s.projects), s.projects === 1 ? 'project' : 'projects'],
  ];
  const shown = cells.filter((c): c is [string, string, string?] => !!c).map(([value, label, mark], i) => {
    const x = 80 + (i % 4) * 238, top = 1092 + Math.floor(i / 4) * 116;
    const sign = mark === 'bead' ? `<circle cx="${x + 9}" cy="${top + 27}" r="9" fill="url(#bead)"/>` : mark === 'bar' ? `<rect x="${x}" y="${top + 18}" width="5" height="18" fill="#e0301e"/>` : '';
    return `<text x="${x}" y="${top}" class="n">${esc(value)}</text>${sign}<text x="${x + (mark === 'bead' ? 26 : mark ? 14 : 0)}" y="${top + 34}" class="l">${esc(label)}</text>`;
  }).join('');
  const firstMonth = y.months.findIndex(m => m.tokens > 0);
  const since = firstMonth > 0 ? `recorded since ${MONTHS[firstMonth]}` : 'the whole year';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1350" width="1080" height="1350" role="img" aria-label="My ${y.label} in Claude Code: ${esc(short(s.prompts))} prompts and ${esc(short(s.tokens))} tokens">
<defs><radialGradient id="bead" cx=".34" cy=".3" r=".75"><stop offset="0" stop-color="#ffb3a8"/><stop offset=".22" stop-color="#ff8f80"/><stop offset=".58" stop-color="#e0301e"/><stop offset="1" stop-color="#9e1a0c"/></radialGradient></defs>
<style>${fontFaces}text{font-family:'Vahid Sora',Sora,system-ui,-apple-system,'Segoe UI',sans-serif;fill:#f2f2f3}.b{font-size:88px;font-weight:800;letter-spacing:-3px}.t{font-size:44px;font-weight:800;letter-spacing:-1px}.d,.m,.l{fill:#a1a1a6;font-family:'Geist Mono',ui-monospace,Menlo,monospace}.d{font-size:24px}.m{font-size:22px}.l{font-size:20px}.n{font-size:44px;font-weight:800;letter-spacing:-1.500px}</style>
<rect width="1080" height="1350" fill="#141416"/>
<text x="80" y="112" class="t">My ${y.label} in Claude Code</text>
${y.festive ? TREE : ''}
${rays}
${peak ? `<circle cx="${peak[0]}" cy="${peak[1]}" r="11" fill="url(#bead)"/>` : ''}
${months}
<text x="${CX}" y="548" text-anchor="middle" class="b">${esc(short(s.prompts))}</text><text x="${CX}" y="584" text-anchor="middle" class="d">prompts</text>
<text x="${CX}" y="672" text-anchor="middle" class="b" style="font-size:64px">${esc(short(s.tokens))}</text><text x="${CX}" y="706" text-anchor="middle" class="d">tokens</text>
${shown}
<circle cx="90" cy="1299" r="10" fill="url(#bead)"/><text x="112" y="1306" class="l">Tokalog, ${since}</text><text x="1000" y="1306" text-anchor="end" class="l">tokalator.ai</text>
</svg>
`;
}
