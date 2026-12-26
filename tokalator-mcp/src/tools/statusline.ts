import { closeSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { localDay } from '../core/claudeCodeUsage.pure.js';
import { mergeLimitSnapshot, type LimitSnapshot } from '../core/trends/plans.pure.js';
import { limitsCachePath } from '../core/trends/sources.js';
import { compareVersions } from '../core/coach/sources.pure.js';
import { cachedLatest } from '../core/coachCache.js';
import { tokalogSegment } from './tokalogSegment.js';

export interface StatuslineInput {
  version?: string;
  model?: { id?: string; display_name?: string };
  transcript_path?: string;
  session_id?: string;
  cost?: { total_cost_usd?: number };
  context_window?: {
    total_input_tokens?: number;
    context_window_size?: number;
    used_percentage?: number;
  };
  prompt_cache?: { hit_ratio?: number | null; warm?: boolean; caching_observed?: boolean; misses?: number; recache_tokens_if_cold?: number | null; last_miss_cause?: { causes?: string[] } | null };
  rate_limits?: { five_hour?: { used_percentage?: number; resets_at?: number }; seven_day?: { used_percentage?: number; resets_at?: number } };
}

/** Saves the documented rate_limits for Tokalator's plan view: current use and each day's peak, nothing else. */
export function saveLimits(input: StatuslineInput, file = limitsCachePath(), now = new Date()): LimitSnapshot | null {
  if (!input.rate_limits) return null;
  let prev: LimitSnapshot | null = null;
  try { prev = JSON.parse(readFileSync(file, 'utf8')) as LimitSnapshot; } catch { /* first snapshot */ }
  const next = mergeLimitSnapshot(prev, input, now, localDay(now.toISOString()));
  if (!next) return null;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
    renameSync(tmp, file);
  } catch { /* cache is optional */ }
  return next;
}

interface Cursor {
  offset: number;
  compactions: number;
}

const MARK = Buffer.from('"subtype":"compact_boundary"');
const NL = 0x0a;
const CHUNK = 1 << 22;

function countIn(buf: Buffer): number {
  let n = 0;
  for (let i = buf.indexOf(MARK); i !== -1; i = buf.indexOf(MARK, i + MARK.length)) n++;
  return n;
}

/** Counts compactions in a transcript, reading only the complete lines added since the last call. */
export function countCompactions(path: string, cacheDir = join(tmpdir(), 'tokalator-statusline')): number {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return 0;
  }
  const cacheFile = join(cacheDir, createHash('sha1').update(path).digest('hex').slice(0, 16) + '.json');
  let cur: Cursor = { offset: 0, compactions: 0 };
  try {
    const saved = JSON.parse(readFileSync(cacheFile, 'utf8')) as Cursor;
    if (saved.offset <= size) cur = saved;
  } catch { /* first run for this transcript */ }
  if (cur.offset === size) return cur.compactions;

  const fd = openSync(path, 'r');
  try {
    let pos = cur.offset;
    let carry = Buffer.alloc(0);
    while (pos < size) {
      const buf = Buffer.alloc(Math.min(CHUNK, size - pos));
      const read = readSync(fd, buf, 0, buf.length, pos);
      if (read <= 0) break;
      pos += read;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, read)]) : buf.subarray(0, read);
      const end = data.lastIndexOf(NL);
      if (end === -1) {
        carry = data;
        continue;
      }
      cur.compactions += countIn(data.subarray(0, end + 1));
      carry = data.subarray(end + 1);
    }
    cur.offset = pos - carry.length;
  } finally {
    closeSync(fd);
  }
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cacheFile, JSON.stringify(cur));
  } catch { /* cache is optional */ }
  return cur.compactions;
}

const tok = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));

function cacheText(c: StatuslineInput['prompt_cache']): string {
  if (!c) return '';
  if (c.warm === false && c.caching_observed) return `cache cold${c.recache_tokens_if_cold ? `, ${tok(c.recache_tokens_if_cold)} to rebuild` : ''}`;
  if (typeof c.hit_ratio !== 'number') return '';
  const cause = c.last_miss_cause?.causes?.map(x => x.replace(/_/g, ' ')).join(', ');
  const misses = c.misses ? `, ${c.misses} miss${c.misses === 1 ? '' : 'es'}${cause ? ` (last: ${cause})` : ''}` : '';
  return `cache ${Math.round(c.hit_ratio * 100)}%${misses}`;
}

/** The plan window closest to its limit. */
function limitText(r: StatuslineInput['rate_limits']): string {
  const windows = [['5h', r?.five_hour?.used_percentage], ['7d', r?.seven_day?.used_percentage]] as const;
  const top = windows.filter(w => typeof w[1] === 'number').sort((a, b) => b[1]! - a[1]!)[0];
  return top ? `${top[0]} ${Math.round(top[1]!)}%` : '';
}

export function formatStatusline(input: StatuslineInput, compactions: number | undefined, color = true, latest: string | null = null): string {
  const paint = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const parts: string[] = [];
  const cw = input.context_window;
  const size = cw?.context_window_size;
  const toCompact = typeof cw?.used_percentage === 'number' ? cw.used_percentage : undefined;
  if (size && toCompact !== undefined) {
    const used = typeof cw?.total_input_tokens === 'number' ? cw.total_input_tokens : (size * toCompact) / 100;
    const pct = (used * 100) / size;
    const filled = Math.round(Math.min(Math.max(pct, 0), 100) / 10);
    const bead = paint(toCompact >= 80 ? '31' : '91', '●');
    parts.push(`${bead} ${tok(used)}/${tok(size)} ${'█'.repeat(filled)}${paint('2', '░'.repeat(10 - filled))} ${Math.round(pct)}%`);
  }
  if (typeof input.cost?.total_cost_usd === 'number') parts.push(`$${input.cost.total_cost_usd.toFixed(2)}`);
  const cache = cacheText(input.prompt_cache);
  if (cache) parts.push(cache);
  const limit = limitText(input.rate_limits);
  if (limit) parts.push(limit);
  if (compactions) parts.push(`${compactions} compaction${compactions === 1 ? '' : 's'}`);
  if (latest && input.version && compareVersions(latest, input.version) > 0) parts.push(paint('91', `↑ ${latest}`));
  return parts.join(paint('2', ' · '));
}

export function statusline(raw: string, color = !process.env.NO_COLOR): string {
  let input: StatuslineInput = {};
  try {
    input = JSON.parse(raw) as StatuslineInput;
  } catch {
    return '';
  }
  const compactions = input.transcript_path ? countCompactions(input.transcript_path) : undefined;
  saveLimits(input);
  const line = formatStatusline(input, compactions, color, input.version ? cachedLatest() : null);
  return [line, tokalogSegment(true, color)].filter(Boolean).join(color ? '\x1b[2m · \x1b[0m' : ' · ');
}
