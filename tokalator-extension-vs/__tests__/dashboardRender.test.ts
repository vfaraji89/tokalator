import * as vm from 'vm';
import { ContextDashboardProvider } from '../src/webview/contextDashboardProvider';
import { parseDashboardMessage } from '../src/webview/messages.pure';
import sample from './fixtures/dashboard.json';

type Data = Record<string, any>;
const html: string = (ContextDashboardProvider.prototype as any).getHtml.call({}, {});
const script = /<script nonce="[^"]*">([\s\S]*?)<\/script>/.exec(html)![1];

const fresh = (): Data => JSON.parse(JSON.stringify(sample)
  .replace(/"__NOW__"/g, () => JSON.stringify(new Date().toISOString()))
  .replace(/"__AGO_(\d+)__"/g, (_, m) => JSON.stringify(new Date(Date.now() - m * 60_000).toISOString()))
  .replace(/"__IN_(-?\d+)__"/g, (_, m) => String(Date.now() + m * 60_000)));

function mount(prefs: Data = {}) {
  const on: Record<string, (e: any) => void> = {};
  const sent: any[] = [];
  const node = () => ({ innerHTML: '', textContent: '', classList: { add() {}, remove() {}, toggle() {} }, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, contains: () => false });
  const nodes: Record<string, any> = {};
  let state = prefs;
  const document = { getElementById: (id: string) => (nodes[id] ??= node()), activeElement: null, addEventListener: (t: string, f: any) => { on[t] = f; }, querySelector: () => null, querySelectorAll: () => [], body: node(), documentElement: node() };
  const window: any = { addEventListener: (t: string, f: any) => { on['w:' + t] = f; }, scrollY: 0, scrollTo() {} };
  vm.runInNewContext(script, { document, window, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, console, acquireVsCodeApi: () => ({ getState: () => state, setState: (s: Data) => { state = s; }, postMessage: (m: any) => sent.push(m) }) });
  return {
    sent,
    show(data: Data) { on['w:message']({ data: { type: 'snapshot', data }, origin: '' }); return nodes.app.innerHTML as string; },
    click(dataset: Data) {
      const el = { dataset, textContent: '', closest: () => el, setAttribute() {} };
      on.click({ target: el, stopPropagation() {}, preventDefault() {} });
    },
  };
}

interface Tag { name: string; attrs: Record<string, string>; parent?: Tag; prev?: Tag }

function parse(markup: string): Tag[] {
  const failed = /Render error: [^<]*/.exec(markup);
  if (failed) throw new Error(failed[0]);
  const open: Tag[] = [];
  const lastChild = new Map<Tag | undefined, Tag>();
  const tags: Tag[] = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:\s*=\s*"[^"]*")?)*)\s*(\/?)>/g;
  const rest = markup.replace(re, (_, close, name, attrs, self) => {
    if (close) {
      const last = open.pop()?.name;
      if (last !== name) throw new Error(`</${name}> closes <${last}>`);
    } else {
      const parent = open[open.length - 1];
      const tag: Tag = { name, parent, prev: lastChild.get(parent), attrs: Object.fromEntries([...attrs.matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)].map((m: RegExpMatchArray) => [m[1], m[2] ?? ''])) };
      tags.push(tag);
      lastChild.set(parent, tag);
      if (!self && !['img', 'br', 'input', 'col', 'hr'].includes(name)) open.push(tag);
    }
    return ' ';
  });
  if (open.length) throw new Error('left open: ' + open.map(t => t.name).join(', '));
  if (/[<]/.test(rest)) throw new Error('stray <: ' + rest.slice(Math.max(0, rest.indexOf('<') - 40), rest.indexOf('<') + 60));
  return tags;
}

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const TABS = ['session', 'harness', 'tokalog'];
const open = { hooks: true, clis: true, tools: true, calls: true, stats: true, files: true, memory: true };

const css = [.../<style[^>]*>([\s\S]*?)<\/style>/.exec(html)![1].replace(/@[\w-]+[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .flatMap(([, selectors, body]) => selectors.split(',').map(s => ({ selector: s.trim(), props: Object.fromEntries(body.split(';').filter(d => d.includes(':')).map(d => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])) })));

function matches(tag: Tag | undefined, parts: string[]): boolean {
  if (!tag) return false;
  const rest = [...parts], own = rest.pop()!;
  const classes = (tag.attrs.class ?? '').split(/\s+/);
  const [, name, tail] = /^([a-z][\w-]*|\*)?(.*)$/.exec(own)!;
  if (/[:[#]/.test(tail) || (name && name !== '*' && name !== tag.name) || tail.split('.').filter(Boolean).some(c => !classes.includes(c))) return false;
  if (!rest.length) return true;
  const join = ['>', '+'].includes(rest[rest.length - 1]) ? rest.pop() : ' ';
  if (join === '+') return matches(tag.prev, rest);
  if (join === '>') return matches(tag.parent, rest);
  for (let p = tag.parent; p; p = p.parent) if (matches(p, rest)) return true;
  return false;
}
const styleOf = (tag: Tag) => Object.assign({}, ...css.map((rule, i) => ({ rule, i })).filter(({ rule }) => matches(tag, rule.selector.split(/\s+/)))
  .map(({ rule, i }) => ({ rule, i, weight: (rule.selector.match(/\./g) ?? []).length * 100 + (rule.selector.match(/(^|\s)[a-z]/g) ?? []).length }))
  .sort((a, b) => a.weight - b.weight || a.i - b.i).map(({ rule }) => rule.props));

describe('dashboard page', () => {
  test.each(TABS)('%s keeps every bead round', tab => {
    const beads = parse(mount({ tab, open }).show({ ...fresh(), costDisplay: 'dollars' })).filter(t => (t.attrs.class ?? '').split(' ').includes('bead'));
    expect(beads.length).toBeGreaterThan(0);
    for (const bead of beads) expect(styleOf(bead)).toMatchObject({ flex: 'none', width: '9px', height: '9px', 'border-radius': '50%' });
  });

  test('Tokalog holds the history and the insight, Session the limits', () => {
    const [session, tokalog] = ['session', 'tokalog'].map(tab => mount({ tab }).show({ ...fresh(), costDisplay: 'dollars' }));
    for (const title of ['Last 7 days', 'Last 20 weeks', 'Tokens per prompt ', ' of tokens', 'Top projects, last 7 days', 'Ask your usage', 'recap card', 'Insight</div>']) expect(tokalog).toContain(title);
    expect(session).toContain('5h limit 62%');
    expect(mount({ tab: 'session' }).show({ ...fresh(), limits: null })).toContain('data-action="limitsHelp"');
  });

  test('a panel saved on the old Insights tab opens Tokalog', () => {
    const out = mount({ tab: 'insights' }).show(fresh());
    expect(out).toContain('data-tab="tokalog" aria-selected="true"');
    expect(out).not.toContain('>Insights<');
  });

  test('the tokens per prompt heading says which way it went', () => {
    const title = (change: number) => { const d = fresh(); d.tokalog.perPrompt.change = change; return /<span>Tokens per prompt ([^<]*)/.exec(mount({ tab: 'tokalog' }).show(d))![1]; };
    expect([title(-0.35), title(0.2), title(0.03)]).toEqual(['fell 35%', 'rose 20%', 'held steady']);
  });

  test('a suggested question reaches the ask command', () => {
    const page = mount({ tab: 'tokalog' });
    page.show(fresh());
    page.click({ action: 'askChip', text: 'Which month was heaviest?' });
    expect(page.sent.pop()).toEqual({ command: 'ask', text: 'Which month was heaviest?' });
  });

  test.each(TABS.flatMap(tab => ['dollars', 'tokens', 'both'].map(cost => [tab, cost])))('%s in %s is well-formed and complete', (tab, costDisplay) => {
    const out = mount({ tab, open }).show({ ...fresh(), costDisplay });
    expect(parse(out).length).toBeGreaterThan(40);
    expect(out).not.toMatch(/undefined|NaN|\[object|Infinity|>null</);
    if (costDisplay === 'tokens') expect(out.match(/.{60}\$\d.{20}/g)).toBeNull();
  });

  test.each(TABS)('%s escapes hostile names from logs, settings and files', tab => {
    const bad = '"><img src=x onerror=alert(1)>\' onmouseover="x';
    const poison = (v: any, key = ''): any => typeof v === 'string'
      ? (/^\d{4}-\d\d|^claude-|^(usd|warn|error|info|ok|watch|fresh|act|act|hit|5h|7d|statusline)$/.test(v) || ['kind', 'id', 'type', 'command', 'tone', 'scope', 'load', 'color'].includes(key) ? v : v + bad)
      : Array.isArray(v) ? v.map(x => poison(x, key)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, poison(x, k)])) : v;
    const out = mount({ tab, open }).show({ ...poison(fresh()), costDisplay: 'dollars' });
    const tags = parse(out);
    expect(tags.filter(t => Object.keys(t.attrs).some(a => a.startsWith('on')))).toEqual([]);
    expect(tags.filter(t => t.name === 'img' && t.attrs.src === 'x')).toEqual([]);
    expect(out).toContain('&lt;img src=x');
  });

  test('renders when any part of the data is missing', () => {
    const broken: string[] = [];
    for (const key of Object.keys(sample)) for (const value of [null, undefined]) for (const tab of TABS) {
      try { parse(mount({ tab, open }).show({ ...fresh(), costDisplay: 'dollars', [key]: value })); } catch (e) { broken.push(`${tab}: ${key}=${value}: ${(e as Error).message}`); }
    }
    expect(broken).toEqual([]);
  });

  test.each(TABS)('every button on %s does something the extension accepts', tab => {
    const page = mount({ tab, open });
    const buttons = parse(page.show({ ...fresh(), costDisplay: 'dollars' })).filter(t => t.attrs['data-action']);
    expect(buttons.length).toBeGreaterThan(4);
    for (const b of buttons) {
      const dataset = Object.fromEntries(Object.entries(b.attrs).filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5), unescape(v)]));
      const before = page.sent.length;
      page.click(dataset);
      const message = page.sent[before];
      if (['tab', 'range'].includes(dataset.action)) expect(message).toBeUndefined();
      else expect([dataset.action, message && parseDashboardMessage(message) !== null]).toEqual([dataset.action, true]);
    }
  });
});
