import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { execFile } from 'child_process';
import { hookFiles } from './claudeHooks';
import { SECRET_FILE_PATTERNS, anchoredGlob, claudeReadDenyGlobs, deniedBy, findSecretFiles, matchesAny, slash } from './secretFiles';

/**
 * Workspace Security Scanner
 *
 * Finds secret files and checks, file by file, whether Claude Code deny rules,
 * VS Code search exclusion, and git ignore rules actually cover them.
 */

export interface SecretCoverage {
  file: string;
  claude: boolean;
  search: boolean;
  gitignored: boolean;
}

export interface SecurityAuditResult {
  score: number; // 0-100
  level: 'protected' | 'partial' | 'unprotected';
  missingConfigs: string[];
  foundSecrets: string[];
  missingGitignore: string[];
  hasClaudeSettings: boolean;
  hasVSCodeExcludes: boolean;
  coverage: SecretCoverage[];
  uncovered: number;
}

export class WorkspaceSecurityScanner {
  private root: string | undefined;

  constructor() {
    const folders = vscode.workspace.workspaceFolders;
    this.root = folders?.[0]?.uri.fsPath;
  }

  async audit(): Promise<SecurityAuditResult> {
    if (!this.root) {
      return { score: 0, level: 'unprotected', missingConfigs: ['No workspace open'], foundSecrets: [], missingGitignore: [], hasClaudeSettings: false, hasVSCodeExcludes: false, coverage: [], uncovered: 0 };
    }

    const foundSecrets = findSecretFiles(this.root);
    const claudeGlobs = this.claudeDenyGlobs();
    const searchGlobs = this.searchExcludeGlobs();
    const ignored = await this.gitIgnored(foundSecrets);

    const coverage: SecretCoverage[] = foundSecrets.map(file => ({
      file,
      claude: deniedBy(claudeGlobs, path.join(this.root!, file)),
      search: matchesAny(file, searchGlobs),
      gitignored: ignored.has(file),
    }));
    const uncovered = coverage.filter(c => !(c.claude && c.search && c.gitignored)).length;
    const hasClaudeSettings = coverage.every(c => c.claude) && claudeGlobs.length > 0;
    const hasVSCodeExcludes = coverage.every(c => c.search) && searchGlobs.length > 0;
    const missingGitignore = coverage.filter(c => !c.gitignored).map(c => c.file);

    if (foundSecrets.length === 0) {
      return { score: 100, level: 'protected', missingConfigs: [], foundSecrets, missingGitignore: [], hasClaudeSettings, hasVSCodeExcludes, coverage, uncovered: 0 };
    }

    const share = (pick: (c: SecretCoverage) => boolean) => coverage.filter(pick).length / coverage.length;
    const score = Math.round(share(c => c.claude) * 45 + share(c => c.search) * 20 + share(c => c.gitignored) * 35);

    const missingConfigs: string[] = [];
    if (!coverage.every(c => c.claude)) missingConfigs.push('.claude/settings.json (Read deny rules)');
    if (!coverage.every(c => c.search)) missingConfigs.push('.vscode/settings.json (search.exclude)');
    if (missingGitignore.length) missingConfigs.push('.gitignore');

    const level = uncovered === 0 ? 'protected' : score >= 50 ? 'partial' : 'unprotected';
    return { score, level, missingConfigs, foundSecrets, missingGitignore, hasClaudeSettings, hasVSCodeExcludes, coverage, uncovered };
  }

  /** Deny rules apply from managed, user, project, and local settings, each path anchored for the file it is in. */
  private claudeDenyGlobs(): string[] {
    return hookFiles(this.root).flatMap(({ scope, file }) => {
      try {
        const source = scope === 'user' ? path.dirname(file) : scope === 'managed' ? undefined : this.root!;
        return claudeReadDenyGlobs(JSON.parse(fs.readFileSync(file, 'utf-8'))?.permissions?.deny).flatMap(g => anchoredGlob(g, this.root!, source) ?? []);
      } catch {
        return [];
      }
    });
  }

  private searchExcludeGlobs(): string[] {
    const config = vscode.workspace.getConfiguration(undefined, vscode.Uri.file(this.root!));
    const enabled = (o: Record<string, unknown> | undefined) => Object.entries(o ?? {}).filter(([, v]) => v === true).map(([k]) => k);
    return [...enabled(config.get('search.exclude')), ...enabled(config.get('files.exclude'))];
  }

  /** Uses git itself so nested .gitignore files, negations, and global excludes all apply. */
  private gitIgnored(files: string[]): Promise<Set<string>> {
    if (!files.length) return Promise.resolve(new Set());
    return new Promise(resolve => {
      execFile('git', ['check-ignore', '--', ...files.map(slash)], { cwd: this.root, timeout: 5000 }, (err, stdout) => {
        const code = (err as { code?: number } | null)?.code;
        if (err && code !== 1) {
          const lines = (fs.existsSync(path.join(this.root!, '.gitignore')) ? fs.readFileSync(path.join(this.root!, '.gitignore'), 'utf-8') : '')
            .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#') && !l.startsWith('!'));
          resolve(new Set(files.filter(f => matchesAny(f, lines))));
          return;
        }
        const out = new Set(stdout.split('\n').map(l => l.trim()).filter(Boolean));
        resolve(new Set(files.filter(f => out.has(slash(f)))));
      });
    });
  }

  // ─── Generators ─────────────────────────────────────────────────────────────

  generateClaudeSettings(): string {
    if (!this.root) return '{}';
    const settingsPath = path.join(this.root, '.claude', 'settings.json');
    let existing: Record<string, unknown> = {};

    if (fs.existsSync(settingsPath)) {
      try {
        existing = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      } catch {
        throw new Error('.claude/settings.json could not be parsed, so it was left unchanged');
      }
    }

    if (!existing.permissions) existing.permissions = { deny: [] };
    const perms = existing.permissions as { deny: string[] };
    if (!perms.deny) perms.deny = [];

    const legacy = new Set(SECRET_FILE_PATTERNS.map(p => `Grep(${p.glob})`));
    perms.deny = perms.deny.filter(r => !legacy.has(r));
    for (const pat of SECRET_FILE_PATTERNS) {
      const readRule = `Read(${pat.glob})`;
      if (!perms.deny.includes(readRule)) perms.deny.push(readRule);
    }

    perms.deny = [...new Set(perms.deny)];
    return JSON.stringify(existing, null, 2);
  }

  generateVSCodeSettings(): string {
    if (!this.root) return '{}';
    const settingsPath = path.join(this.root, '.vscode', 'settings.json');
    let existing: Record<string, unknown> = {};

    if (fs.existsSync(settingsPath)) {
      try {
        const raw = fs.readFileSync(settingsPath, 'utf-8');
        // Strip single-line comments but not // inside strings (e.g. URLs)
        const stripped = raw.replace(/^(\s*)(\/\/.*)$/gm, '$1').replace(/,\s*([}\]])/g, '$1');
        existing = JSON.parse(stripped);
      } catch {
        throw new Error('.vscode/settings.json could not be parsed (block comments or other JSONC), so it was left unchanged');
      }
    }

    const searchExclude: Record<string, boolean> = (existing['search.exclude'] as Record<string, boolean>) || {};
    for (const pat of SECRET_FILE_PATTERNS) searchExclude[pat.glob] = true;
    existing['search.exclude'] = searchExclude;

    return JSON.stringify(existing, null, 2);
  }

  generateGitignorePatch(): string | null {
    if (!this.root) return null;
    const gitignorePath = path.join(this.root, '.gitignore');
    const content = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf-8') : '';
    const required = ['.env*', '!.env.example', '*.pem', '*.key', 'id_rsa*', '*.p12', '*.pfx',
      'credentials.json', 'service-account*.json', '.npmrc', '.pypirc', '*.keystore', '.htpasswd', '.netrc',
      'secrets.yml', 'secrets.yaml', '*.jks', 'token.json'];
    const lines = new Set(content.split(/\r?\n/).map(l => l.trim()));
    const missing = required.filter(p => !lines.has(p) || (p === '!.env.example' && !lines.has('.env*')));
    if (missing.length === 0) return null;
    return '\n# Secret files (added by Tokalator)\n' + missing.join('\n') + '\n';
  }

  async applyAll(): Promise<string[]> {
    if (!this.root) return [];
    const applied: string[] = [];
    const claudeJson = this.generateClaudeSettings();
    const vscodeSettings = this.generateVSCodeSettings();

    // Claude settings
    const claudeDir = path.join(this.root, '.claude');
    if (!fs.existsSync(claudeDir)) fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(path.join(claudeDir, 'settings.json'), claudeJson, 'utf-8');
    applied.push('.claude/settings.json');

    // VS Code settings
    const vscodeDir = path.join(this.root, '.vscode');
    if (!fs.existsSync(vscodeDir)) fs.mkdirSync(vscodeDir, { recursive: true });
    fs.writeFileSync(path.join(vscodeDir, 'settings.json'), vscodeSettings, 'utf-8');
    applied.push('.vscode/settings.json');

    // Gitignore
    const patch = this.generateGitignorePatch();
    if (patch) {
      fs.appendFileSync(path.join(this.root, '.gitignore'), patch);
      applied.push('.gitignore');
    }

    return applied;
  }
}
