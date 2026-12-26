// Copied from tokalator-extension-vs/src/core/coach/sources.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Parsers for two public Claude Code pages: the changelog and the commands reference.
 * Pure: no Node or vscode imports, shared with the MCP server and CLI.
 */

export const CHANGELOG_URL = 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md';
export const COMMANDS_URL = 'https://code.claude.com/docs/en/commands.md';
export const CHANGELOG_PAGE = 'https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md';

export type ItemKind = 'added' | 'fixed' | 'changed' | 'improved' | 'removed' | 'other';

export interface ChangelogItem {
  kind: ItemKind;
  text: string;
  scope?: string;
}

export interface ChangelogEntry {
  version: string;
  items: ChangelogItem[];
}

export interface CommandInfo {
  name: string;
  args: string;
  summary: string;
  aliases: string[];
  removedIn?: string;
  addedIn?: string;
}

const VERSION = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/;

export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre = ''] = v.trim().replace(/^v/i, '').split(/[-+]/, 2);
    return { nums: core.split('.').map(n => parseInt(n, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

export const isVersion = (v: unknown): v is string => typeof v === 'string' && new RegExp(`^${VERSION.source}$`).test(v);

const KIND_WORDS: [RegExp, ItemKind][] = [
  [/^(added|add|adds|new|introduced)\b/i, 'added'],
  [/^(fixed|fix|fixes|resolved)\b/i, 'fixed'],
  [/^(removed|remove|removes|dropped|deprecated)\b/i, 'removed'],
  [/^(improved|improve|improves|reduced|faster|optimized|sped)\b/i, 'improved'],
  [/^(changed|change|changes|updated|update|renamed|moved|made|switched|replaced)\b/i, 'changed'],
];

const SCOPE = /^(?:\[([^\]]{1,40})\]\s*|([A-Z][\w.-]*(?: [\w.-]+){0,2}):\s+)/;

export function parseItem(raw: string): ChangelogItem {
  let text = raw.trim();
  let scope: string | undefined;
  const m = SCOPE.exec(text);
  if (m && (m[1] || !KIND_WORDS.some(([re]) => re.test(m[2])))) {
    scope = (m[1] ?? m[2]).trim();
    text = text.slice(m[0].length).trim();
  }
  const kind = KIND_WORDS.find(([re]) => re.test(text))?.[1] ?? 'other';
  return scope ? { kind, text, scope } : { kind, text };
}

export function parseChangelog(md: string): ChangelogEntry[] {
  const out: ChangelogEntry[] = [];
  let cur: ChangelogEntry | null = null;
  let item: string | null = null;
  const flush = () => {
    if (cur && item !== null && item.trim()) cur.items.push(parseItem(item));
    item = null;
  };
  for (const line of md.split(/\r?\n/)) {
    const h = /^#{2,3}\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?/.exec(line);
    if (h) {
      flush();
      cur = { version: h[1], items: [] };
      out.push(cur);
      continue;
    }
    if (/^#/.test(line)) { flush(); cur = null; continue; }
    if (!cur) continue;
    const b = /^[-*+]\s+(.*)$/.exec(line);
    if (b) { flush(); item = b[1]; continue; }
    if (item !== null && /^\s+\S/.test(line)) item += ' ' + line.trim().replace(/^[-*+]\s+/, '');
    else if (!line.trim()) flush();
  }
  flush();
  return out;
}

export function latestVersion(entries: ChangelogEntry[]): string | null {
  return entries.reduce<string | null>((a, e) => (!a || compareVersions(e.version, a) > 0 ? e.version : a), null);
}

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
}

function stripTags(text: string): string {
  let before: string;
  do {
    before = text;
    text = text.replace(/<[^>]+>/g, '');
  } while (text !== before);
  return text;
}

function plain(md: string): string {
  return stripTags(md
    .replace(/\*\*\[([^\]]*)\]\([^)]*\)\.?\*\*\.?\s*/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1'))
    .replace(/\s+/g, ' ')
    .trim();
}

const firstSentence = (s: string) => {
  const m = /^(.+?[.!?])(?=\s+[A-Z`/(]|$)/.exec(s);
  return (m ? m[1] : s).trim();
};

const minVersion = (vs: string[]) => vs.reduce<string | undefined>((a, v) => (!a || compareVersions(v, a) < 0 ? v : a), undefined);

export function parseCommands(md: string): CommandInfo[] {
  const out: CommandInfo[] = [];
  const seen = new Set<string>();
  for (const line of md.split(/\r?\n/)) {
    if (!/^\|\s*`\//.test(line)) continue;
    const [first, ...rest] = cells(line);
    const desc = rest.join(' | ');
    const text = plain(desc);
    const removedIn = /\bremoved in v?(\d+\.\d+\.\d+)/i.exec(desc)?.[1];
    const requires = Array.from(desc.matchAll(/\b(?:requires|added in) (?:Claude Code )?v(\d+\.\d+\.\d+)(?: or later)?/gi)).map(m => m[1]);
    const aliases = Array.from((/\baliases?: ((?:`\/[^`]+`(?:,\s*|\s+and\s+|\s+or\s+)?)+)/i.exec(desc)?.[1] ?? '').matchAll(/`(\/[^`\s]+)`/g)).map(m => m[1]);
    const summary = firstSentence(text.replace(/^removed in v?\d+\.\d+\.\d+\.\s*/i, ''));
    for (const code of Array.from(first.matchAll(/`([^`]+)`/g)).map(m => m[1].trim())) {
      const m = /^(\/[\w:.-]+)\s*(.*)$/.exec(code);
      if (!m || seen.has(m[1])) continue;
      seen.add(m[1]);
      const addedIn = minVersion(requires);
      out.push({
        name: m[1], args: m[2], summary, aliases,
        ...(removedIn && { removedIn }),
        ...(addedIn && { addedIn }),
      });
    }
  }
  return out;
}

export function findCommand(commands: CommandInfo[], name: string): CommandInfo | undefined {
  const n = name.startsWith('/') ? name : '/' + name;
  return commands.find(c => c.name === n) ?? commands.find(c => c.aliases.includes(n));
}

/** True when the commands page lists the command for this version: present, not yet removed, and old enough. */
export function commandAvailable(commands: CommandInfo[], name: string, installed: string | null, arg?: RegExp): boolean {
  const c = findCommand(commands, name);
  if (!c) return false;
  if (arg && !arg.test(c.args)) return false;
  if (c.removedIn && (!installed || compareVersions(installed, c.removedIn) >= 0)) return false;
  if (c.addedIn && (!installed || compareVersions(installed, c.addedIn) < 0)) return false;
  return true;
}
