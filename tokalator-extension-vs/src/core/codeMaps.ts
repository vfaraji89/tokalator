import * as fs from 'fs';
import * as path from 'path';
import { SKIP_DIRS } from './workspace/facts.pure';

const SUPPORTED = ['.cjs', '.js', '.jsx', '.mjs', '.py', '.ts', '.tsx'];
const MAX_BYTES = 1_000_000;

interface SymbolInfo { type: string; name: string; line: number; info: string }
export interface ModuleFact { file: string; summary: string; exports: string[]; importedBy: number }

export function pythonDetails(text: string): { symbols: SymbolInfo[]; imports: string[]; summary: string } {
  const lines = text.split('\n');
  const symbols: SymbolInfo[] = [];
  const imports = new Set<string>();
  const stack: { indent: number; name: string }[] = [];
  const docAt = (i: number) => {
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (!t) continue;
      const m = /^[rRuU]?("""|''')(.*)/.exec(t);
      return m ? m[2].replace(/("""|''').*$/, '').trim() : '';
    }
    return '';
  };
  lines.forEach((line, i) => {
    const def = /^(\s*)(async\s+def|def|class)\s+([A-Za-z_]\w*)/.exec(line);
    if (def) {
      const indent = def[1].length;
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      const name = [...stack.map(s => s.name), def[3]].join('.');
      const type = def[2] === 'class' ? 'class' : def[2].startsWith('async') ? 'async function' : 'function';
      symbols.push({ type, name, line: i + 1, info: docAt(i) || 'Read source for behavior' });
      stack.push({ indent, name: def[3] });
      return;
    }
    const imp = /^\s*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/.exec(line);
    if (imp) imp[1].split(',').forEach(n => imports.add(n.trim()));
    const from = /^\s*from\s+(\.*[\w.]*)\s+import\b/.exec(line);
    if (from) imports.add(from[1]);
  });
  const first = lines.find(l => l.trim() && !l.startsWith('#'))?.trim() ?? '';
  const summary = /^[rRuU]?("""|''')/.test(first) ? first.replace(/^[rRuU]?("""|''')/, '').replace(/("""|''').*$/, '').trim() : '';
  return { symbols, imports: [...imports].sort(), summary };
}

export function jsDetails(text: string): { symbols: SymbolInfo[]; imports: string[]; summary: string } {
  const masked = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, m => m.replace(/[^\n]/g, ' '));
  const pattern = /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(async\s+)?(function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;
  const comments = [...text.matchAll(/\/\*\*([\s\S]*?)\*\//g)];
  const firstLine = (comment: RegExpMatchArray) =>
    comment[1].split('\n').map(l => l.trim().replace(/^\*+/, '').trim()).find(l => l && !l.startsWith('@')) ?? '';
  const symbols: SymbolInfo[] = [];
  for (const m of masked.matchAll(pattern)) {
    const declaration = m[0].replace(/^\n+/, '');
    if (['const', 'let', 'var'].includes(m[2]) && /^\s/.test(declaration) && !declaration.includes('export')) continue;
    const start = (m.index ?? 0) + m[0].length - m[0].trimStart().length;
    const preceding = [...comments].reverse().find(c => (c.index ?? 0) + c[0].length <= start && !text.slice((c.index ?? 0) + c[0].length, start).trim());
    symbols.push({
      type: (m[1] ? 'async ' : '') + m[2],
      name: m[3],
      line: masked.slice(0, start).split('\n').length,
      info: (preceding && firstLine(preceding)) || 'JS/TS declaration; read source for behavior',
    });
  }
  const imports = new Set<string>();
  for (const m of masked.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]|\bimport\s*(?:\(\s*)?['"]([^'"]+)['"]/g)) {
    const dep = m[1] ?? m[2] ?? m[3];
    if (dep) imports.add(dep);
  }
  const summary = comments.length && !text.slice(0, comments[0].index).trim() ? firstLine(comments[0]) : '';
  return { symbols, imports: [...imports].sort(), summary };
}

function role(name: string): string {
  const parts = name.split('/');
  const base = parts[parts.length - 1];
  if (['page.tsx', 'page.jsx', 'page.ts', 'page.js', 'route.ts', 'route.js'].includes(base) && parts.includes('app')) {
    const route = '/' + parts.slice(parts.indexOf('app') + 1, -1).filter(p => !p.startsWith('(') && !p.startsWith('@')).join('/');
    return `${base.startsWith('route') ? 'HTTP handler' : 'Page'}: ${route} (filesystem route; base paths/rewrites not applied)`;
  }
  if (name.toLowerCase().includes('test') || name.includes('__tests__')) return 'Test/support file (path convention)';
  if (base === 'extension.ts') return 'Editor extension entry point (filename convention)';
  if (['cli.ts', 'cli.js', '__main__.py'].includes(base)) return 'CLI entry point (filename convention)';
  return 'Source module';
}

function resolveImport(name: string, dependency: string, names: Set<string>): string | null {
  if (!dependency.startsWith('.') || name.endsWith('.py')) return null;
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(name), dependency));
  const candidates = [candidate, ...SUPPORTED.map(e => candidate + e), ...SUPPORTED.map(e => `${candidate}/index${e}`)];
  if (/\.(m|c)?js$/.test(candidate)) candidates.push(...['.ts', '.tsx'].map(e => candidate.replace(/\.(m|c)?js$/, e)));
  return candidates.find(c => names.has(c)) ?? null;
}

/** Source modules with their first doc line, top declarations and how many other modules import them. Read locally; nothing leaves the machine. */
export function codeMapFacts(root: string, files: string[]): ModuleFact[] {
  const sources = files.filter(f => SUPPORTED.includes(path.posix.extname(f)) && !f.split('/').some(p => SKIP_DIRS.has(p) || p.startsWith('.')) && !/\.d\.ts$|\.min\.js$/.test(f));
  const names = new Set(sources);
  const modules: (ModuleFact & { imports: string[] })[] = [];
  for (const file of sources) {
    const full = path.join(root, file);
    let text: string;
    try { if (fs.statSync(full).size > MAX_BYTES) continue; text = fs.readFileSync(full, 'utf8'); } catch { continue; }
    const d = file.endsWith('.py') ? pythonDetails(text) : jsDetails(text);
    const top = d.symbols.filter(s => !s.name.includes('.') && s.type !== 'let' && s.type !== 'var').map(s => s.name);
    modules.push({ file, summary: d.summary || role(file), exports: [...new Set(top)].slice(0, 6), importedBy: 0, imports: d.imports.map(i => resolveImport(file, i, names)).filter((x): x is string => !!x) });
  }
  const byFile = new Map(modules.map(m => [m.file, m]));
  for (const m of modules) for (const i of new Set(m.imports)) { const t = byFile.get(i); if (t && t !== m) t.importedBy++; }
  return modules.map(({ imports: _imports, ...m }) => m);
}

/** Module list for a prompt, grouped by folder. Over the size limit, the most imported modules are kept and the rest are counted per folder. */
export function renderModuleFacts(modules: ModuleFact[], maxChars = 24_000): string {
  const line = (m: ModuleFact) => `- ${m.file}${m.importedBy ? ` (imported by ${m.importedBy})` : ''}: ${m.summary.replace(/\.$/, '')}${m.exports.length ? `. Declares ${m.exports.join(', ')}` : ''}`;
  const kept = new Set<string>();
  let size = 0;
  for (const m of [...modules].sort((a, b) => b.importedBy - a.importedBy || a.file.localeCompare(b.file))) {
    const n = line(m).length + 1;
    if (size + n > maxChars) continue;
    kept.add(m.file);
    size += n;
  }
  const out: string[] = [];
  const dirs = [...new Set(modules.map(m => path.posix.dirname(m.file)))].sort();
  for (const dir of dirs) {
    const inDir = modules.filter(m => path.posix.dirname(m.file) === dir).sort((a, b) => a.file.localeCompare(b.file));
    const shown = inDir.filter(m => kept.has(m.file));
    out.push(...shown.map(line));
    if (shown.length < inDir.length) out.push(`- ${dir}/: ${inDir.length - shown.length} more module${inDir.length - shown.length === 1 ? '' : 's'}`);
  }
  return out.join('\n');
}
