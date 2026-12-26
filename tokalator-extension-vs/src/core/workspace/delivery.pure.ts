import * as path from 'path';

export type AgentTarget = 'claude' | 'claude-vscode';
export const AGENT_TARGETS: AgentTarget[] = ['claude', 'claude-vscode'];
export const TARGET_LABELS: Record<AgentTarget, string> = {
  claude: 'Claude Code in a terminal',
  'claude-vscode': 'Claude Code panel (prompt filled in, you press Enter)',
};

export interface Installed { claudeCli: string | null; claudeExtension: boolean }

export type DeliveryPlan =
  | { target: 'claude'; kind: 'terminal'; name: string; shellPath: string; shellArgs: string[]; cwd: string }
  | { target: 'claude-vscode'; kind: 'uri'; uri: string };

export function availableTargets(i: Installed): AgentTarget[] {
  return AGENT_TARGETS.filter(t => (t === 'claude' ? !!i.claudeCli : i.claudeExtension));
}

/** An executable on PATH, as a shell would find it. On Windows, also name.exe and name.cmd. */
export function findOnPath(name: string, envPath: string | undefined, platform: NodeJS.Platform, isFile: (p: string) => boolean): string | null {
  const sep = platform === 'win32' ? ';' : ':';
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.cmd`, name] : [name];
  for (const dir of (envPath ?? '').split(sep).filter(Boolean)) for (const n of names) { const p = join(dir, n); if (isFile(p)) return p; }
  return null;
}

/** How a prompt reaches the agent. The CLI gets it as one argument, so no shell quoting is involved. */
export function deliveryPlan(target: AgentTarget, prompt: string, ctx: { root: string; claudeCli?: string | null; uriScheme: string }): DeliveryPlan {
  switch (target) {
    case 'claude': return { target, kind: 'terminal', name: 'Tokalator: Claude Code', shellPath: ctx.claudeCli || 'claude', shellArgs: [prompt], cwd: ctx.root };
    case 'claude-vscode': return { target, kind: 'uri', uri: `${ctx.uriScheme}://anthropic.claude-code/open?prompt=${encodeURIComponent(prompt)}` };
  }
}
