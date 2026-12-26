// Bundles the MCP server and CLI into single files: node scripts/bundle.mjs <out-dir> [server|cli|tokalog ...]
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? join(root, '..', 'claude-plugin', 'mcp'));
const which = process.argv.slice(3).length ? process.argv.slice(3) : ['server', 'cli', 'tokalog'];
const entries = { server: 'src/index.ts', cli: 'src/cli.ts', tokalog: 'src/tokalog.ts' };

await build({
  entryPoints: Object.fromEntries(which.map(k => [k, join(root, entries[k])])),
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  minify: true,
  splitting: false,
  ignoreAnnotations: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@anthropic-ai/tokenizer/claude.json'],
  logLevel: 'warning',
});

const require = createRequire(join(root, 'package.json'));
const pkg = join(out, 'node_modules', '@anthropic-ai', 'tokenizer');
mkdirSync(pkg, { recursive: true });
copyFileSync(require.resolve('@anthropic-ai/tokenizer/claude.json'), join(pkg, 'claude.json'));
writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@anthropic-ai/tokenizer', private: true }) + '\n');
writeFileSync(join(out, 'package.json'), JSON.stringify({ type: 'module', private: true }) + '\n');
console.log(`bundle: ${which.join(', ')} -> ${out}`);
