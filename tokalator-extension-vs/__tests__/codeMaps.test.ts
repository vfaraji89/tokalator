import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { codeMapFacts, jsDetails, pythonDetails, renderModuleFacts } from '../src/core/codeMaps';

describe('code maps extraction', () => {
  it('finds JS/TS declarations, JSDoc first lines, and imports', () => {
    const r = jsDetails("/** Budget helpers. */\nimport { a } from './a';\n\n/** Add two numbers. */\nexport function add(x: number, y: number) { return x + y; }\nexport const total = 1;\nconst local = 2;\nexport interface Budget { n: number }\n");
    expect(r.summary).toBe('Budget helpers.');
    expect(r.imports).toEqual(['./a']);
    expect(r.symbols.map(s => [s.type, s.name, s.line])).toEqual([['function', 'add', 5], ['const', 'total', 6], ['const', 'local', 7], ['interface', 'Budget', 8]]);
    expect(r.symbols[0].info).toBe('Add two numbers.');
  });

  it('finds nested Python definitions, docstrings, and imports', () => {
    const r = pythonDetails('"""Module doc."""\nimport os, sys\nfrom .core import x\n\nclass Store:\n    """Holds items."""\n    def get(self):\n        return 1\n\nasync def fetch():\n    pass\n');
    expect(r.summary).toBe('Module doc.');
    expect(r.imports).toEqual(['.core', 'os', 'sys']);
    expect(r.symbols.map(s => [s.type, s.name, s.line, s.info])).toEqual([
      ['class', 'Store', 5, 'Holds items.'],
      ['function', 'Store.get', 7, 'Read source for behavior'],
      ['async function', 'fetch', 10, 'Read source for behavior'],
    ]);
  });

  it('counts importers and keeps the most imported modules when over the limit', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-maps-'));
    fs.writeFileSync(path.join(root, 'a.ts'), "import { u } from './u';\nexport const a = u;\n");
    fs.writeFileSync(path.join(root, 'b.ts'), "import { u } from './u';\nexport const b = u;\n");
    fs.writeFileSync(path.join(root, 'u.ts'), '/** Shared. */\nexport const u = 1;\n');
    const facts = codeMapFacts(root, ['a.ts', 'b.ts', 'u.ts', 'u.d.ts']);
    expect(facts.map(m => [m.file, m.importedBy])).toEqual([['a.ts', 0], ['b.ts', 0], ['u.ts', 2]]);
    expect(renderModuleFacts(facts, 60)).toBe('- u.ts (imported by 2): Shared. Declares u\n- ./: 2 more modules');
  });
});
