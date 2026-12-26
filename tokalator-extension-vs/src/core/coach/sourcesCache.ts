import * as fs from 'fs';
import * as path from 'path';
import { fetchIfStale, type FetchFn, type FetchMeta } from './fetch.pure';
import { CHANGELOG_URL, COMMANDS_URL, parseChangelog, parseCommands, type ChangelogEntry, type CommandInfo } from './sources.pure';

export interface KeyValueStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

const PAGES = {
  changelog: { url: CHANGELOG_URL, file: 'changelog.md', key: 'tokalator.ccSources.changelog' },
  commands: { url: COMMANDS_URL, file: 'commands.md', key: 'tokalator.ccSources.commands' },
} as const;

type Page = keyof typeof PAGES;

/** The Claude Code changelog and commands page, downloaded at most once a day and read from disk offline. */
export class ClaudeCodeSources {
  private parsed: { changelog?: ChangelogEntry[]; commands?: CommandInfo[] } = {};
  private running: Promise<boolean> | null = null;

  constructor(
    private readonly dir: string,
    private readonly state: KeyValueStore,
    private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
  ) {}

  changelog(): ChangelogEntry[] {
    return (this.parsed.changelog ??= this.read('changelog', parseChangelog));
  }

  commands(): CommandInfo[] {
    return (this.parsed.commands ??= this.read('commands', parseCommands));
  }

  refresh(now = Date.now()): Promise<boolean> {
    if (!this.running) this.running = this.run(now).finally(() => { this.running = null; });
    return this.running;
  }

  private read<T>(page: Page, parse: (md: string) => T[]): T[] {
    try {
      return parse(fs.readFileSync(path.join(this.dir, PAGES[page].file), 'utf8'));
    } catch {
      return [];
    }
  }

  private async run(now: number): Promise<boolean> {
    let changed = false;
    for (const page of Object.keys(PAGES) as Page[]) {
      const p = PAGES[page];
      const file = path.join(this.dir, p.file);
      const r = await fetchIfStale(p.url, this.state.get<FetchMeta>(p.key), { fetch: this.fetchFn, now, hasBody: fs.existsSync(file) });
      if (r.status === 'fresh') continue;
      if (r.status === 'updated') {
        await fs.promises.mkdir(this.dir, { recursive: true });
        await fs.promises.writeFile(file + '.tmp', r.body, 'utf8');
        await fs.promises.rename(file + '.tmp', file);
        delete this.parsed[page];
        changed = true;
      }
      await this.state.update(p.key, r.meta);
    }
    return changed;
  }
}
