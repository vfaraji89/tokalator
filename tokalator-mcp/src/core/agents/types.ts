// Copied from tokalator-extension-vs/src/core/agents/types.ts by scripts/sync.mjs. Do not edit.
import type { ClaudeCodeTurn, ClaudeCodeUsageRecord } from '../claudeCodeUsage.pure.js';

export type AgentId = 'claude-code';

export const AGENT_LABELS: Record<AgentId, string> = { 'claude-code': 'Claude Code' };

export type AgentUsageRecord = ClaudeCodeUsageRecord;

/** One user prompt. */
export type AgentTurn = ClaudeCodeTurn;
