#!/usr/bin/env node
const HELP = `
Tokalator: token counts, context budget and Claude Code usage

Usage:
  tokalator count [--model <id>] <file> [<file>...] | --text "<text>"
  tokalator budget [--model <id>] [--turns <n>] [--instructions <n>] <file> [<file>...]
  tokalator preview [--model <id>] <current_tokens>
  tokalator models
  tokalator usage [--days <n>] [--all | --project <dir>] [--by branch|pr|model|day] [--watch] [--json]
  tokalator harness [--days <n>] [--project <dir>] [--json]
  tokalator waste [--session <id>] [--project <dir>] [--json]
  tokalator doctor [--days <n>] [--project <dir>] [--json]
  tokalator advise [--days <n>] [--all | --project <dir>] [--subscription] [--json]
  tokalator updates [--days <n>] [--project <dir>] [--json]
  tokalator next [--project <dir>] [--json]
  tokalator report [--month|--week] [--offset <n>] [--all | --project <dir>] [--json]
                   [--github] [--no-git] [--budget <usd>] [--plan claude=max] [--observed] [--no-detect]
                   [--no-changes]
  tokalator limits [--json]
  tokalator statusline          (reads Claude Code's statusline JSON on stdin)

Commands:
  count       Tokens in files or text
  budget      Budget: files, system overhead, conversation
  preview     Next-turn usage and turns left
  models      Claude models with context and prices
  usage       Claude Code requests, tokens and API-equivalent cost
  harness     What loads before you type and what it costs
  waste       Repeated reads, huge results, error loops, idle MCP servers
  doctor      Harness, waste, pricing and log health on one screen
  advise      Model and effort advice from your own history
  updates     Claude Code releases since yours that touch what you use
  next        The one Claude Code command worth running next
  limits      Usage-limit forecast: used, reset, burn rate, time and turns left
  report      Month or week trends: spend, ROI proxies, cache, waste, plan fit, next changes
  statusline  One line for Claude Code's status line

Examples:
  tokalator usage --by branch --days 30
  tokalator harness
  tokalator doctor
  tokalator next
  tokalator report --week
  echo '{...}' | tokalator statusline
`.trim();
function usageError(message) {
    console.error(`Error: ${message}`);
    process.exit(2);
}
function intArg(flag, raw, min, max) {
    if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max)
        usageError(`${flag} takes a whole number from ${min} to ${max}`);
    return Number(raw);
}
const VALUE_FLAGS = new Set(['--model', '--turns', '--instructions', '--text', '--days', '--project', '--by', '--session', '--offset', '--budget', '--plan']);
function parseArgs(argv) {
    const a = {
        command: '', turns: 0, instructions: 0, positional: [], all: false, watch: false, json: false, subscription: false,
        period: 'month', offset: 0, git: true, github: false, plans: {}, observed: false, detect: true, changes: true,
    };
    const args = argv.slice(2);
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--help' || arg === '-h') {
            console.log(HELP);
            process.exit(0);
        }
        if (VALUE_FLAGS.has(arg)) {
            const value = args[++i];
            if (value === undefined || value === '' || VALUE_FLAGS.has(value))
                usageError(`${arg} needs a value`);
            switch (arg) {
                case '--model':
                    a.model = value;
                    break;
                case '--turns':
                    a.turns = intArg(arg, value, 0, 100_000);
                    break;
                case '--instructions':
                    a.instructions = intArg(arg, value, 0, 10_000);
                    break;
                case '--text':
                    a.text = value;
                    break;
                case '--days':
                    a.days = intArg(arg, value, 1, 90);
                    break;
                case '--project':
                    a.project = value;
                    break;
                case '--by':
                    a.by = value;
                    break;
                case '--session':
                    a.session = value;
                    break;
                case '--offset':
                    a.offset = intArg(arg, value, 0, 24);
                    break;
                case '--budget': {
                    const n = Number(value);
                    if (!/^\d+(\.\d+)?$/.test(value) || !(n > 0))
                        usageError('--budget takes a dollar amount above 0');
                    a.budget = n;
                    break;
                }
                case '--plan': {
                    const [k, v, extra] = value.split('=');
                    if (!k || !v || extra !== undefined)
                        usageError('--plan takes claude=<plan>, for example claude=max');
                    a.plans[k] = v;
                    break;
                }
            }
        }
        else if (arg === '--all')
            a.all = true;
        else if (arg === '--watch')
            a.watch = true;
        else if (arg === '--json')
            a.json = true;
        else if (arg === '--subscription')
            a.subscription = true;
        else if (arg === '--month' || arg === '--week')
            a.period = arg === '--week' ? 'week' : 'month';
        else if (arg === '--github')
            a.github = true;
        else if (arg === '--no-git')
            a.git = false;
        else if (arg === '--observed')
            a.observed = true;
        else if (arg === '--no-detect')
            a.detect = false;
        else if (arg === '--no-changes')
            a.changes = false;
        else if (arg.startsWith('-') && arg !== '-')
            usageError(`unknown option ${arg.slice(0, 40)}`);
        else if (!a.command)
            a.command = arg;
        else
            a.positional.push(arg);
    }
    return a;
}
/** Prints a tool result; a result that is an error goes to stderr with exit code 2 for a bad argument, 1 otherwise. */
function emit(result, render) {
    if (/^Unknown model /.test(result))
        usageError(result);
    if (/^Error[: ]/.test(result)) {
        console.error(result);
        process.exitCode = 1;
        return;
    }
    console.log(render(result));
    if (/\nErrors:\n/.test(result))
        process.exitCode = 1;
}
async function readStdin() {
    const chunks = [];
    for await (const c of process.stdin)
        chunks.push(c);
    return Buffer.concat(chunks).toString('utf8');
}
async function tokenCounter() {
    const { TokenizerService } = await import('./core/tokenizerService.js');
    const t = new TokenizerService();
    return { t, count: (text) => t.countTokens(text) };
}
const out = (v) => console.log(JSON.stringify(v, null, 2));
async function main() {
    const a = parseArgs(process.argv);
    if (!a.command) {
        console.log(HELP);
        return;
    }
    switch (a.command) {
        case 'statusline': {
            const { statusline } = await import('./tools/statusline.js');
            process.stdout.write(statusline(await readStdin()) + '\n');
            return;
        }
        case 'count': {
            const [{ countTokens }, { pretty }, { t }] = await Promise.all([import('./tools/countTokens.js'), import('./core/ui.js'), tokenCounter()]);
            if (a.text) {
                emit(await countTokens({ text: a.text, model: a.model }, t), pretty);
            }
            else if (!a.positional.length) {
                usageError('provide at least one file path, or use --text "<text>"');
            }
            else {
                for (const file of a.positional) {
                    if (a.positional.length > 1)
                        console.log(`\n── ${file} ──`);
                    emit(await countTokens({ file, model: a.model }, t), pretty);
                }
            }
            t.dispose();
            return;
        }
        case 'budget': {
            if (!a.positional.length) {
                usageError('provide at least one file path');
            }
            const [{ estimateBudget }, { pretty }, { t }] = await Promise.all([import('./tools/estimateBudget.js'), import('./core/ui.js'), tokenCounter()]);
            emit(await estimateBudget({ files: a.positional, model: a.model, chat_turns: a.turns, instruction_files: a.instructions }, t), pretty);
            t.dispose();
            return;
        }
        case 'preview': {
            const raw = a.positional[0];
            if (!raw || !/^\d+$/.test(raw))
                usageError('provide the current token count as a whole number, for example: tokalator preview 42000');
            const [{ previewTurn }, { pretty }] = await Promise.all([import('./tools/previewTurn.js'), import('./core/ui.js')]);
            emit(previewTurn({ current_tokens: parseInt(raw, 10), model: a.model }), pretty);
            return;
        }
        case 'models': {
            const [{ listModels }, { pretty }] = await Promise.all([import('./tools/listModels.js'), import('./core/ui.js')]);
            console.log(pretty(listModels()));
            return;
        }
        case 'usage': {
            const opts = { days: a.days, all: a.all, project: a.project };
            if (a.by) {
                const { GROUPS, usageBy, formatUsageBy } = await import('./tools/usageBy.js');
                if (!GROUPS.includes(a.by)) {
                    usageError(`--by takes ${GROUPS.join(', ')}`);
                }
                const r = await usageBy({ ...opts, by: a.by });
                if (a.json)
                    out(r);
                else
                    console.log(formatUsageBy(r));
                return;
            }
            const [{ claudeCodeUsage, formatUsage }, { ui }] = await Promise.all([import('./tools/claudeCodeUsage.js'), import('./core/ui.js')]);
            if (a.json)
                return out(await claudeCodeUsage(opts));
            if (!a.watch)
                return console.log(formatUsage(await claudeCodeUsage(opts)));
            process.on('SIGINT', () => { process.stdout.write('\x1b[?25h\n'); process.exit(0); });
            process.stdout.write('\x1b[?25l');
            for (;;) {
                const report = formatUsage(await claudeCodeUsage(opts));
                process.stdout.write('\x1b[2J\x1b[H' + report + '\n\n' + ui.dim(`  Updated ${new Date().toLocaleTimeString()}  ·  Ctrl+C to stop`) + '\n');
                await new Promise(r => setTimeout(r, 5000));
            }
        }
        case 'harness': {
            const [{ harnessReport, formatHarness }, { t, count }] = await Promise.all([import('./tools/harness.js'), tokenCounter()]);
            const r = await harnessReport({ days: a.days, project: a.project }, count);
            if (a.json)
                out(r);
            else
                console.log(formatHarness(r));
            t.dispose();
            return;
        }
        case 'waste': {
            const [{ sessionWaste, formatWaste }, { t, count }] = await Promise.all([import('./tools/harness.js'), tokenCounter()]);
            const r = await sessionWaste({ session: a.session, project: a.project }, count);
            if (a.json)
                out(r);
            else
                console.log(formatWaste(r));
            t.dispose();
            return;
        }
        case 'doctor': {
            const [{ doctor, formatDoctor }, { t, count }] = await Promise.all([import('./tools/doctor.js'), tokenCounter()]);
            const r = await doctor({ days: a.days, project: a.project }, count);
            if (a.json)
                out(r);
            else
                console.log(formatDoctor(r));
            t.dispose();
            return;
        }
        case 'advise': {
            const { advise, formatAdvice } = await import('./tools/advise.js');
            const r = await advise({ days: a.days, all: a.all, project: a.project, subscription: a.subscription });
            if (a.json)
                out(r);
            else
                console.log(formatAdvice(r));
            return;
        }
        case 'updates': {
            const { claudeCodeUpdates, formatUpdates } = await import('./tools/coach.js');
            const r = await claudeCodeUpdates({ days: a.days, project: a.project });
            if (a.json)
                out(r);
            else
                console.log(formatUpdates(r));
            return;
        }
        case 'next': {
            const [{ nextCommandFor, formatNext }, { t, count }] = await Promise.all([import('./tools/coach.js'), tokenCounter()]);
            const r = await nextCommandFor({ project: a.project }, count);
            if (a.json)
                out(r);
            else
                console.log(formatNext(r));
            return;
        }
        case 'limits': {
            const [{ usageLimits, formatLimits }, { ui }] = await Promise.all([import('./tools/limits.js'), import('./core/ui.js')]);
            const r = await usageLimits();
            if (a.json)
                out(r);
            else
                console.log(formatLimits(r, ui.color));
            return;
        }
        case 'report': {
            const [{ usageReport, formatReport }, { ui }, { t, count }, { VENDORS }] = await Promise.all([import('./tools/report.js'), import('./core/ui.js'), tokenCounter(), import('./core/trends/plans.pure.js')]);
            for (const vendor of Object.keys(a.plans))
                if (!VENDORS.includes(vendor))
                    usageError('--plan takes claude=<plan>, for example claude=max');
            const r = await usageReport({
                period: a.period, offset: a.offset, project: a.project, all: a.all, git: a.git, github: a.github, budget: a.budget,
                plans: a.plans, observed: a.observed, detect: a.detect, changes: a.changes ? count : false,
            });
            if (a.json)
                out(r);
            else
                console.log(formatReport(r, ui.color));
            t.dispose();
            return;
        }
        default:
            usageError(`unknown command "${a.command.slice(0, 40)}". Run tokalator --help`);
    }
}
main().catch(err => {
    console.error('Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
});
export {};
