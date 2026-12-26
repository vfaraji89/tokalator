// Copied from tokalator-extension-vs/src/core/advisor/classify.pure.ts by scripts/sync.mjs. Do not edit.
import { thinkingShare, type TurnFeatures } from './features.pure.js';

export type TaskClass = 'lookup' | 'mechanical' | 'debug' | 'design' | 'autonomous' | 'other';

export const TASK_CLASSES: TaskClass[] = ['lookup', 'mechanical', 'debug', 'design', 'autonomous'];

export const CLASS_LABELS: Record<TaskClass, string> = {
  lookup: 'Lookups',
  mechanical: 'Small edits',
  debug: 'Debug loops',
  design: 'Design',
  autonomous: 'Long runs',
  other: 'Other',
};

export const LOOKUP_MAX_TOOLS = 8;
export const MECHANICAL_MAX_EDIT_CHARS = 3000;
export const MECHANICAL_MAX_THINKING_SHARE = 0.5;
export const DEBUG_MIN_ERROR_STREAK = 2;
export const DEBUG_MIN_ERRORS = 3;
export const DESIGN_MIN_THINKING_SHARE = 0.45;
export const AUTONOMOUS_MIN_TOOLS = 40;
export const AUTONOMOUS_MIN_MINUTES = 20;

export function classifyTurn(t: TurnFeatures): TaskClass {
  const share = thinkingShare(t);
  const minutes = (t.end - t.start) / 60_000;
  if (t.planMode) return 'design';
  if (t.maxErrorStreak >= DEBUG_MIN_ERROR_STREAK || t.toolErrors >= DEBUG_MIN_ERRORS) return 'debug';
  if (t.tools.total >= AUTONOMOUS_MIN_TOOLS || minutes >= AUTONOMOUS_MIN_MINUTES) return 'autonomous';
  if (t.tools.edit === 0 && t.tools.total <= LOOKUP_MAX_TOOLS) return share >= DESIGN_MIN_THINKING_SHARE ? 'design' : 'lookup';
  if (t.tools.edit > 0 && t.editChars <= MECHANICAL_MAX_EDIT_CHARS && share <= MECHANICAL_MAX_THINKING_SHARE) return 'mechanical';
  if (share >= DESIGN_MIN_THINKING_SHARE) return 'design';
  return 'other';
}
