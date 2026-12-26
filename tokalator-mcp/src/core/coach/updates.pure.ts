// Copied from tokalator-extension-vs/src/core/coach/updates.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Which Claude Code releases the user skipped and which of their items touch what the user actually uses.
 * Pure: no Node or vscode imports, shared with the MCP server and CLI. Reads no prompt text.
 */
import { mcpServerOf } from '../harness/session.pure.js';
import { compareVersions, findCommand, isVersion, latestVersion, type ChangelogEntry, type ChangelogItem, type CommandInfo, type ItemKind } from './sources.pure.js';

export const RELEVANT_ITEMS = 3;
export const TITLE_MAX = 58;

export interface UsageProfile {
  installed: string | null;
  tools: Record<string, number>;
  mcpServers: Record<string, number>;
  hooks: Record<string, number>;
  skills: Record<string, number>;
  plugins: Record<string, number>;
  commands: Record<string, number>;
  models: Record<string, number>;
  entrypoints: Record<string, number>;
  windows: boolean;
}

export type ReasonKind = 'mcp' | 'command' | 'tool' | 'hooks' | 'skill' | 'plugin' | 'model' | 'client';

export interface Reason {
  kind: ReasonKind;
  name: string;
  count: number;
}

export interface RelevantItem {
  version: string;
  kind: ItemKind;
  title: string;
  text: string;
  reason: Reason;
  score: number;
}

export interface RemovedCommand {
  name: string;
  removedIn: string;
  uses: number;
  gone: boolean;
}

export interface UpdatesReport {
  installed: string | null;
  latest: string | null;
  versions: string[];
  totalItems: number;
  relevantCount: number;
  items: RelevantItem[];
  rest: number;
  removed: RemovedCommand[];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const bump = (m: Record<string, number>, k: string, n = 1) => { if (k) m[k] = (m[k] ?? 0) + n; };

const COMMAND_TAG = /<command-name>\s*(\/?[\w:.-]+)\s*<\/command-name>/g;

export class UsageProfileCollector {
  private p: UsageProfile = { installed: null, tools: {}, mcpServers: {}, hooks: {}, skills: {}, plugins: {}, commands: {}, models: {}, entrypoints: {}, windows: false };
  private versionAt = '';
  private seenTools = new Set<string>();

  addLine(line: string): void {
    if (!line || line[0] !== '{') return;
    let j: Json;
    try { j = JSON.parse(line); } catch { return; }
    const type = str(j.type);
    const ts = str(j.timestamp);
    if (isVersion(j.version) && ts >= this.versionAt) { this.versionAt = ts; this.p.installed = j.version; }
    if (/^[A-Za-z]:\\/.test(str(j.cwd))) this.p.windows = true;
    if (type === 'assistant') this.assistant(j);
    else if (type === 'user') this.user(j);
    else if (type === 'attachment') this.attachment(obj(j.attachment));
    else if (type === 'system') this.system(j);
  }

  addText(text: string): void {
    for (const line of text.split('\n')) this.addLine(line);
  }

  get profile(): UsageProfile {
    return this.p;
  }

  private assistant(j: Json): void {
    const msg = obj(j.message);
    const model = str(msg.model);
    const id = str(msg.id);
    if (model && !model.startsWith('<') && id && !this.seenTools.has('m:' + id)) {
      this.seenTools.add('m:' + id);
      bump(this.p.models, model);
      if (j.isSidechain !== true) bump(this.p.entrypoints, str(j.entrypoint));
    }
    for (const b of Array.isArray(msg.content) ? msg.content : []) {
      const block = obj(b);
      if (block.type !== 'tool_use' || !str(block.id) || this.seenTools.has(str(block.id))) continue;
      this.seenTools.add(str(block.id));
      const name = str(block.name);
      const server = mcpServerOf(name);
      if (server) bump(this.p.mcpServers, server);
      else bump(this.p.tools, name);
      if (name === 'Skill') this.skill(str(obj(block.input).skill));
    }
  }

  private skill(name: string): void {
    if (!name) return;
    bump(this.p.skills, name);
    if (name.includes(':')) bump(this.p.plugins, name.split(':')[0]);
  }

  private user(j: Json): void {
    const content = obj(j.message).content;
    const text = typeof content === 'string' ? content
      : Array.isArray(content) ? content.map(b => (obj(b).type === 'text' ? str(obj(b).text) : '')).join('\n') : '';
    if (!text.includes('<command-name>')) return;
    for (const m of text.matchAll(COMMAND_TAG)) this.command(m[1]);
  }

  private command(raw: string): void {
    const name = raw.startsWith('/') ? raw : '/' + raw;
    bump(this.p.commands, name);
  }

  private attachment(a: Json): void {
    const t = str(a.type);
    if ((t === 'hook_success' || t === 'hook_additional_context' || t === 'hook_error') && str(a.hookEvent)) bump(this.p.hooks, str(a.hookEvent));
    else if (t === 'invoked_skills') for (const k of Array.isArray(a.skills) ? a.skills : []) this.skill(str(obj(k).name));
    else if (t === 'mcp_instructions_delta') for (const n of Array.isArray(a.addedNames) ? a.addedNames : []) if (str(n) && !(str(n) in this.p.mcpServers)) this.p.mcpServers[str(n)] = 0;
  }

  private system(j: Json): void {
    if (j.subtype === 'stop_hook_summary' && typeof j.hookCount === 'number' && j.hookCount > 0) bump(this.p.hooks, 'Stop');
  }
}

export function usageProfile(lines: Iterable<string>): UsageProfile {
  const c = new UsageProfileCollector();
  for (const l of lines) c.addLine(l);
  return c.profile;
}

export function skippedVersions(entries: ChangelogEntry[], installed: string | null): ChangelogEntry[] {
  if (!installed) return [];
  return entries.filter(e => compareVersions(e.version, installed) > 0).sort((a, b) => compareVersions(b.version, a.version));
}

export function itemTitle(text: string, max = TITLE_MAX): string {
  let t = text.replace(/\s*\((?:anthropics\/claude-code)?#\d+\)/g, '').replace(/\s+/g, ' ').trim();
  const cut = /[;:]\s|\s\(/.exec(t);
  if (cut && cut.index >= 20) t = t.slice(0, cut.index);
  t = t.replace(/[.,]$/, '');
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const space = head.lastIndexOf(' ');
  return (space > max * 0.6 ? head.slice(0, space) : head.slice(0, max - 1)).replace(/[\s,;:]+$/, '') + '…';
}

export const SPECIFIC_WEIGHT = 4;
const NEW_KINDS = new Set<ItemKind>(['added', 'changed', 'removed']);
const KIND_WEIGHT: Record<ItemKind, number> ={ removed: 3, added: 2, changed: 2, improved: 1, fixed: 1, other: 1 };

const SURFACES: [RegExp, (p: UsageProfile) => boolean][] = [
  [/^(vs ?code|ide)$/i, p => (p.entrypoints['claude-vscode'] ?? 0) > 0],
  [/^jetbrains$/i, p => Object.keys(p.entrypoints).some(e => /jetbrains/i.test(e))],
  [/^windows$/i, p => p.windows],
  [/^(claude code on the web|cloud.*|claude tag|claude desktop|desktop|remote control|self-hosted runner|gateway|sdk|agent sdk|bedrock|vertex)$/i, () => false],
];

function scopeFits(item: ChangelogItem, p: UsageProfile): boolean | null {
  if (!item.scope) return null;
  const s = SURFACES.find(([re]) => re.test(item.scope!));
  return s ? s[1](p) : null;
}

export function modelLabel(id: string): string | null {
  const m = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d))?(?:\D|$)/i.exec(id);
  if (!m) return null;
  return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? '.' + m[3] : ''}`;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const total = (m: Record<string, number>) => Object.values(m).reduce((n, v) => n + v, 0);

function match(item: ChangelogItem, p: UsageProfile): { reason: Reason; weight: number } | null {
  const text = item.scope ? `${item.scope}: ${item.text}` : item.text;
  const subject = item.scope ? `${item.scope}: ${itemTitle(item.text, 90)}` : itemTitle(item.text, 90);
  const found: { reason: Reason; weight: number }[] = [];
  for (const m of text.matchAll(/`?(\/[a-z][\w:-]*)`?/g)) {
    const uses = p.commands[m[1]] ?? 0;
    if (uses) found.push({ reason: { kind: 'command', name: m[1], count: uses }, weight: 5 });
  }
  for (const [server, uses] of Object.entries(p.mcpServers)) {
    if (server.length >= 3 && new RegExp(`\\b${escape(server)}\\b`, 'i').test(text)) found.push({ reason: { kind: 'mcp', name: server, count: uses }, weight: 5 });
  }
  const servers = Object.keys(p.mcpServers).length;
  if (servers && /\bMCP\b/.test(subject)) found.push({ reason: { kind: 'mcp', name: 'MCP', count: servers }, weight: 3 });
  const hooks = total(p.hooks);
  const event = Object.keys(p.hooks).find(e => /\bhooks?\b/i.test(text) && new RegExp(`\\b${escape(e)}\\b`).test(text));
  if (event) found.push({ reason: { kind: 'hooks', name: event, count: p.hooks[event] }, weight: 4 });
  else if (hooks && /\bhooks?\b/i.test(subject)) found.push({ reason: { kind: 'hooks', name: 'hooks', count: hooks }, weight: 3 });
  for (const [plugin, uses] of Object.entries(p.plugins)) {
    if (plugin.length >= 3 && new RegExp(`\\b${escape(plugin)}\\b`, 'i').test(text)) found.push({ reason: { kind: 'plugin', name: plugin, count: uses }, weight: 4 });
  }
  const skills = total(p.skills);
  if (skills && /\bskills?\b/i.test(subject)) found.push({ reason: { kind: 'skill', name: 'skills', count: skills }, weight: 2 });
  for (const [model, uses] of Object.entries(p.models)) {
    const label = modelLabel(model);
    if (label && new RegExp(`\\b${escape(label)}(?![.\\d])`).test(text)) found.push({ reason: { kind: 'model', name: label, count: uses }, weight: 4 });
  }
  for (const [tool, uses] of Object.entries(p.tools)) {
    if (tool.length < 3 || !/^[A-Z]/.test(tool)) continue;
    if (new RegExp(`(?:\`${escape(tool)}\`|\\b${escape(tool)} (?:tool|calls?|commands?|results?)\\b|(?<!^)(?<![.!?] )\\b${escape(tool)}\\b(?!\\.\\w))`).test(subject)) {
      found.push({ reason: { kind: 'tool', name: tool, count: uses }, weight: 2 });
    }
  }
  if (scopeFits(item, p)) found.push({ reason: { kind: 'client', name: item.scope!, count: total(p.entrypoints) }, weight: 2 });
  return found.sort((a, b) => b.weight - a.weight || b.reason.count - a.reason.count)[0] ?? null;
}

export function relevantItems(entries: ChangelogEntry[], p: UsageProfile): RelevantItem[] {
  const out: RelevantItem[] = [];
  for (const e of entries) {
    for (const item of e.items) {
      if (scopeFits(item, p) === false) continue;
      const m = match(item, p);
      if (!m || (m.weight < SPECIFIC_WEIGHT && !NEW_KINDS.has(item.kind))) continue;
      out.push({ version: e.version, kind: item.kind, title: itemTitle(item.text), text: item.text, reason: m.reason, score: m.weight * KIND_WEIGHT[item.kind] });
    }
  }
  return out.sort((a, b) => b.score - a.score || compareVersions(b.version, a.version));
}

export function removedCommands(commands: CommandInfo[], p: UsageProfile): RemovedCommand[] {
  const out: RemovedCommand[] = [];
  for (const [name, uses] of Object.entries(p.commands)) {
    const c = findCommand(commands, name);
    if (c?.removedIn) out.push({ name: c.name, removedIn: c.removedIn, uses, gone: !!p.installed && compareVersions(p.installed, c.removedIn) >= 0 });
  }
  return out.sort((a, b) => b.uses - a.uses);
}

export function updatesReport(changelog: ChangelogEntry[], commands: CommandInfo[], p: UsageProfile): UpdatesReport {
  const skipped = skippedVersions(changelog, p.installed);
  const relevant = relevantItems(skipped, p);
  const seen = new Set<string>();
  const distinct = relevant.filter(r => { const k = `${r.reason.kind}:${r.reason.name}`; return seen.has(k) ? false : (seen.add(k), true); });
  const items = [...distinct, ...relevant.filter(r => !distinct.includes(r))].slice(0, RELEVANT_ITEMS);
  const totalItems = skipped.reduce((n, e) => n + e.items.length, 0);
  return {
    installed: p.installed,
    latest: latestVersion(changelog),
    versions: skipped.map(e => e.version),
    totalItems,
    relevantCount: relevant.length,
    items,
    rest: totalItems - items.length,
    removed: removedCommands(commands, p),
  };
}

export const hasUpdate = (r: Pick<UpdatesReport, 'installed' | 'latest'>): boolean =>
  !!r.installed && !!r.latest && compareVersions(r.latest, r.installed) > 0;
