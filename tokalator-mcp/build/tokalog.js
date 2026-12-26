#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RATE_CATALOG } from './core/catalog.generated.js';
import { TOKALOG_VERSION } from './core/tokalog/ledger.pure.js';
import { ledgerPath, syncLedger, tokalogHome } from './core/tokalog/ledgerIO.js';
import { recapSvg } from './core/tokalog/recap.pure.js';
import { tokalogView, yearView } from './core/tokalog/view.pure.js';
import { ratesByKey } from './core/trends/rollup.pure.js';
import { saveLimits } from './tools/statusline.js';
import { formatTokalog } from './tools/tokalog.js';
import { syncInBackground, tokalogSegment } from './tools/tokalogSegment.js';
const HELP = `Tokalog ${TOKALOG_VERSION}: your Claude Code year, kept on this computer

Usage:
  tokalog [--json]                 The last 7 days, 20-week heatmap, top projects
  tokalog recap [--out <file>]     Year recap as an SVG image, without project names
  tokalog sync [--background]      Save new sessions to the ledger
  tokalog statusline [--compact]   Today's counts for a status line
  tokalog --version

The ledger holds daily counts and project folder names, no prompt text: ${ledgerPath()}`;
function fail(message) {
    console.error(`${message}\nRun tokalog --help for usage.`);
    process.exit(2);
}
const FLAGS = { report: ['--json'], recap: ['--out'], sync: ['--background', '--quiet'], statusline: ['--compact'] };
async function main(argv) {
    if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
        console.log(HELP);
        return;
    }
    if (argv[0] === '--version') {
        console.log(TOKALOG_VERSION);
        return;
    }
    const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'report';
    const rest = argv[0] === command ? argv.slice(1) : argv;
    if (!Object.hasOwn(FLAGS, command))
        fail(`Unknown command ${command.slice(0, 40)}`);
    let outFile = null;
    for (let i = 0; i < rest.length; i++) {
        if (!FLAGS[command].includes(rest[i]))
            fail(`Unknown option ${rest[i].slice(0, 40)}`);
        if (rest[i] === '--out' && !(outFile = rest[++i] ?? null))
            fail('--out takes a file name');
    }
    if (command === 'statusline') {
        if (!process.stdin.isTTY) {
            const chunks = [];
            for await (const c of process.stdin)
                chunks.push(c);
            try {
                saveLimits(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            }
            catch { /* not Claude Code's JSON */ }
        }
        if (!tokalogSegment(false, false))
            syncInBackground();
        process.stdout.write(tokalogSegment(rest.includes('--compact'), !process.env.NO_COLOR) + '\n');
        return;
    }
    if (command === 'sync' && rest.includes('--background')) {
        syncInBackground();
        return;
    }
    const ledger = await syncLedger(ratesByKey(RATE_CATALOG.map(m => ({ ...m }))), command === 'sync' ? {} : {
        onUnsaved: () => console.error(`Tokalog: up to date below, but not saved, because this session cannot write to ${tokalogHome()}.`),
    });
    const view = tokalogView(ledger);
    if (command === 'sync') {
        if (!rest.includes('--quiet'))
            console.log(`Tokalog: ${view.ranges.year.prompts.toLocaleString('en-US')} prompts in ${view.yearLabel}, saved to ${ledgerPath()}`);
    }
    else if (command === 'recap') {
        if (!view.ranges.year.requests) {
            console.log('Tokalog: no Claude Code usage recorded this year yet.');
            return;
        }
        const file = resolve(outFile ?? `tokalog-${view.yearLabel}.svg`);
        writeFileSync(file, recapSvg(yearView(ledger)), { flag: outFile ? 'w' : 'wx' });
        console.log(`Saved ${file}`);
    }
    else
        console.log(rest.includes('--json') ? JSON.stringify(view, null, 2) : formatTokalog(view));
}
main(process.argv.slice(2)).catch((e) => {
    console.error(`Tokalog: ${e.code === 'EEXIST' ? `${e.path} exists. Pass --out to choose a file or replace it.` : e.message}`);
    process.exitCode = 1;
});
