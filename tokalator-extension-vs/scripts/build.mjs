import * as esbuild from 'esbuild';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const watch = process.argv.includes('--watch');

const ranks = {
  '@anthropic-ai/tokenizer/claude.json': 'claude',
};

const ranksExternal = {
  name: 'ranks-external',
  setup(build) {
    build.onResolve({ filter: /^@anthropic-ai\/tokenizer\/claude\.json$/ }, args => ({ path: `./ranks/${ranks[args.path]}.js`, external: true }));
  },
};

const extension = {
  absWorkingDir: root,
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  sourcemap: true,
  minify: !watch,
  logLevel: watch ? 'info' : 'warning',
  plugins: [ranksExternal],
};

const rankFiles = Object.entries(ranks).map(([spec, name]) => ({
  absWorkingDir: root,
  stdin: { contents: `module.exports = require(${JSON.stringify(spec)});`, resolveDir: root, loader: 'js' },
  bundle: true,
  outfile: `dist/ranks/${name}.js`,
  format: 'cjs',
  platform: 'node',
  minify: true,
}));

if (watch) {
  await Promise.all(rankFiles.map(o => esbuild.build(o)));
  const ctx = await esbuild.context(extension);
  await ctx.watch();
} else {
  await Promise.all([extension, ...rankFiles].map(o => esbuild.build(o)));
}
