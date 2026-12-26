import { RULE_IDS, type RuleId } from '../core/coach/coach.pure';

export type DashboardMessage =
  | { command: 'openFile' | 'closeTab'; uri: string }
  | { command: 'openMemory'; path: string }
  | { command: 'openHook' | 'removeHook' | 'harnessAction' | 'harnessCopy'; i: number }
  | { command: 'coachCopy' | 'coachDismiss'; id: RuleId }
  | { command: 'switchModel'; modelId: string }
  | { command: 'setCostDisplay'; mode: 'dollars' | 'tokens' | 'both' }
  | { command: 'adviceCopy' | 'adviceDismiss'; id: string }
  | { command: 'sessionHandoff' | 'sessionResume'; sessionId: string }
  | { command: 'ask'; text: string }
  | { command: 'refresh' | 'refreshPricing' | 'secure' | 'skillGen' | 'settingsGen'
      | 'companionCommand' | 'codeMaps' | 'hooksReport' | 'hooksPause' | 'openSettings' | 'openKariyer' | 'openSite' | 'openAppliedAi'
      | 'updateCopy' | 'updateOpen' | 'instructionsDoctor' | 'contextIgnore' | 'recap' | 'limitsHelp' | 'insightCopy' };

const BARE = new Set(['refresh', 'refreshPricing', 'secure', 'skillGen', 'settingsGen',
  'companionCommand', 'codeMaps', 'hooksReport', 'hooksPause', 'openSettings', 'openKariyer', 'openSite', 'openAppliedAi',
  'updateCopy', 'updateOpen', 'instructionsDoctor', 'contextIgnore', 'recap', 'limitsHelp', 'insightCopy']);

const MAX = 2048;
const text = (v: unknown, max = MAX): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const index = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d{1,4}$/.test(v) ? Number(v) : typeof v === 'number' && Number.isInteger(v) ? v : NaN;
  return n >= 0 && n < 10_000 ? n : null;
};
const MODEL = /^[a-z0-9][a-z0-9.:\-[\]]{1,63}$/i;
const ID = /^[a-z0-9][a-z0-9|:._-]{0,127}$/i;
const SESSION = /^[\w-]{1,64}$/;
const URI = /^(file|untitled|vscode-userdata|vscode-remote|vscode-notebook-cell):/;

export function parseDashboardMessage(raw: unknown): DashboardMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const c = m.command;
  if (typeof c !== 'string') return null;
  if (BARE.has(c)) return { command: c } as DashboardMessage;
  if (c === 'sessionHandoff' || c === 'sessionResume') return typeof m.sessionId === 'string' && SESSION.test(m.sessionId) ? { command: c, sessionId: m.sessionId } : null;
  if (c === 'ask') return text(m.text, 500) && m.text.trim() ? { command: c, text: m.text.trim() } : null;
  switch (c) {
    case 'openFile': case 'closeTab':
      return text(m.uri) && URI.test(m.uri) ? { command: c, uri: m.uri } : null;
    case 'openMemory':
      return text(m.path) ? { command: c, path: m.path } : null;
    case 'openHook': case 'removeHook': case 'harnessAction': case 'harnessCopy': {
      const i = index(m.i);
      return i === null ? null : { command: c, i };
    }
    case 'switchModel':
      return typeof m.modelId === 'string' && MODEL.test(m.modelId) ? { command: c, modelId: m.modelId } : null;
    case 'setCostDisplay':
      return m.mode === 'dollars' || m.mode === 'tokens' || m.mode === 'both' ? { command: c, mode: m.mode } : null;
    case 'adviceCopy': case 'adviceDismiss':
      return typeof m.id === 'string' && ID.test(m.id) ? { command: c, id: m.id } : null;
    case 'coachCopy': case 'coachDismiss':
      return (RULE_IDS as readonly unknown[]).includes(m.id) ? { command: c, id: m.id as RuleId } : null;
  }
  return null;
}
