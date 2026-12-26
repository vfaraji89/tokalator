import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { findSecretFiles } from '../secretFiles';
import { SKIP_DIRS, buildFacts, type WorkspaceFacts } from './facts.pure';

export const readRel = (root: string) => (rel: string) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return ''; } };
export const existsRel = (root: string) => (rel: string) => fs.existsSync(path.join(root, rel));

/** Tracked and unignored files, from git when it is a repository, otherwise a walk that skips dependency and build folders. */
export function listFiles(root: string): string[] {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], { timeout: 15_000, maxBuffer: 64 * 1024 * 1024 });
    return [...new Set(out.toString('utf8').split('\0').filter(Boolean))].filter(f => fs.existsSync(path.join(root, f))).sort();
  } catch {
    const names: string[] = [];
    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full); } else names.push(path.relative(root, full).split(path.sep).join('/'));
      }
    };
    walk(root);
    return names.sort();
  }
}

export function gatherFacts(root: string, count: (text: string) => number, files = listFiles(root)): WorkspaceFacts {
  return buildFacts({ rootName: path.basename(root), files, read: readRel(root), exists: existsRel(root), secretPaths: findSecretFiles(root).map(f => f.split(path.sep).join('/')), count });
}
