// Copied from tokalator-extension-vs/src/core/tokalog/ledgerIO.ts by scripts/sync.mjs. Do not edit.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { projectName } from '../claudeCodeUsage.pure.js';
import { projectHash, type RatesFor } from '../trends/rollup.pure.js';
import { claudeProjectsRoot, claudeSources, nodeIO, repoRootOf } from '../trends/sources.js';
import { updateStore } from '../trends/update.pure.js';
import { LEDGER_KEEP_DAYS, emptyLedger, importTrends, parseLedger, type Ledger } from './ledger.pure.js';
import { segmentOf, tokalogView, type Segment } from './view.pure.js';

export const tokalogHome = (): string => process.env.TOKALOG_HOME || path.join(os.homedir(), '.tokalog');
export const ledgerPath = (): string => path.join(tokalogHome(), 'ledger.json');
export const segmentPath = (): string => path.join(tokalogHome(), 'segment.json');

const readText = (file: string) => fs.promises.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });

async function writeAtomic(file: string, text: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmp, text, { mode: 0o600 });
  await fs.promises.rename(tmp, file);
}

/** The saved ledger. An unreadable file is moved aside, never overwritten; one from a newer version throws. */
export async function readLedger(): Promise<Ledger> {
  const text = await readText(ledgerPath());
  if (text === null) return emptyLedger();
  try {
    return parseLedger(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    await fs.promises.rename(ledgerPath(), path.join(tokalogHome(), `ledger.unreadable-${Date.now()}.json`));
    return emptyLedger();
  }
}

/** Reads sessions that changed since the last sync and saves the ledger. Safe to run from several processes: a lost write is re-read next time. */
export async function syncLedger(rates: RatesFor, opts: { now?: Date; importFrom?: string; onUnsaved?: () => void } = {}): Promise<Ledger> {
  const now = opts.now ?? new Date();
  const ledger = await readLedger();
  if (opts.importFrom) {
    const text = await readText(opts.importFrom);
    if (text) try { importTrends(ledger, JSON.parse(text)); } catch { /* unreadable trends cache */ }
  }
  const root = claudeProjectsRoot();
  const dirs = (await fs.promises.readdir(root).catch(() => [] as string[])).map(n => path.join(root, n));
  const projectOf = (cwd: string) => {
    const repo = repoRootOf(cwd);
    if (repo) ledger.names[projectHash(repo)] = projectName(repo);
    return repo;
  };
  await updateStore(ledger.store, await claudeSources(dirs), nodeIO, { rates, projectOf, now, keepDays: LEDGER_KEEP_DAYS });
  ledger.syncedAt = now.toISOString();
  try {
    await writeAtomic(ledgerPath(), JSON.stringify(ledger));
    await writeAtomic(segmentPath(), JSON.stringify(segmentOf(tokalogView(ledger, now), now)));
  } catch (e) {
    if (!opts.onUnsaved || !['EPERM', 'EACCES', 'EROFS'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
    opts.onUnsaved();
  }
  return ledger;
}

export function readSegment(): Segment | null {
  try { return JSON.parse(fs.readFileSync(segmentPath(), 'utf8')) as Segment; } catch { return null; }
}
