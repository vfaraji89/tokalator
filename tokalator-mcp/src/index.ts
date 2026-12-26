/**
 * Tokalator MCP Server
 *
 * Exposes token counting, budget analysis, and Claude Code usage to Claude Code.
 * Uses stdio transport — all logging goes to stderr (stdout is reserved for JSON-RPC).
 *
 * Tools:
 *  count_tokens    — Count tokens in text or a file
 *  estimate_budget — Full budget breakdown for a list of files
 *  preview_turn    — Preview estimated cost of next chat turn
 *  list_models     — List available Claude model profiles
 *  claude_code_usage — Turns, tokens, cache hits, and API-equivalent cost from local Claude Code logs
 *  harness_report  — What loads before you type, what it costs, and what to drop
 *  session_waste   — Repeated reads, huge results, error loops, idle MCP servers in a session
 *  claude_code_updates — Releases since the installed Claude Code that touch what you use
 *  next_command    — The one Claude Code command worth running next
 *  usage_report    — Month or week trends, ROI proxies and plan fit
 *  usage_limits    — Usage-limit forecast and alarm level
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
// z is re-exported by tool schemas; keep dependency but remove unused direct import

import { TokenizerService } from './core/tokenizerService.js';
import { countTokens, countTokensSchema } from './tools/countTokens.js';
import { estimateBudget, estimateBudgetSchema } from './tools/estimateBudget.js';
import { previewTurn, previewTurnSchema } from './tools/previewTurn.js';
import { listModels } from './tools/listModels.js';
import { claudeCodeUsage, claudeCodeUsageSchema, formatUsage } from './tools/claudeCodeUsage.js';
import { formatHarness, formatWaste, harnessReport, harnessReportSchema, sessionWaste, sessionWasteSchema } from './tools/harness.js';
import { claudeCodeUpdates, formatNext, formatUpdates, nextCommandFor, nextSchema, updatesSchema } from './tools/coach.js';
import { formatReport, usageReport, usageReportSchema } from './tools/report.js';
import { formatLimits, usageLimits } from './tools/limits.js';

const tokenizer = new TokenizerService();

const reply = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  ...(/^(Error[: ]|Unknown model )/.test(text) ? { isError: true } : {}),
});

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const READ_ONLY_WEB = { ...READ_ONLY, openWorldHint: true };

const server = new McpServer({
  name: 'tokalator',
  version: '4.26.0',
});

// ── count_tokens ──────────────────────────────────────────────────────────────

server.registerTool(
  'count_tokens',
  {
    title: 'Count tokens',
    annotations: READ_ONLY,
    description: 'Count tokens in a text string or file (approximate for current Claude models). Provide either `text` or `file` (path).',
    inputSchema: countTokensSchema,
  },
  async (input) => reply(await countTokens(input, tokenizer)),
);

// ── estimate_budget ───────────────────────────────────────────────────────────

server.registerTool(
  'estimate_budget',
  {
    title: 'Estimate token budget',
    annotations: READ_ONLY,
    description: 'Estimate the token budget for a set of files plus conversation overhead. Returns a full breakdown: files, system prompt, instructions, conversation, and output reservation.',
    inputSchema: estimateBudgetSchema,
  },
  async (input) => reply(await estimateBudget(input, tokenizer)),
);

// ── preview_turn ──────────────────────────────────────────────────────────────

server.registerTool(
  'preview_turn',
  {
    title: 'Preview next turn',
    annotations: READ_ONLY,
    description: 'Preview the estimated token cost of the next chat turn. Shows current usage, projected usage after the turn, and how many turns remain before hitting the context limit.',
    inputSchema: previewTurnSchema,
  },
  async (input) => reply(previewTurn(input)),
);

// ── list_models ───────────────────────────────────────────────────────────────

server.registerTool(
  'list_models',
  {
    title: 'List Claude models',
    annotations: READ_ONLY,
    description: 'List the Claude models this server knows, with context window and max output tokens.',
    inputSchema: {},
  },
  async () => reply(listModels()),
);

// ── claude_code_usage ─────────────────────────────────────────────────────────

server.registerTool(
  'claude_code_usage',
  {
    title: 'Claude Code usage',
    annotations: READ_ONLY,
    description: 'Summarize Claude Code usage from local session logs (CLI and VS Code extension): turns, requests, input, output, and cache tokens, cache hit rate, and API-equivalent cost by model, project, and client. Defaults to the current project and the last 7 days. API-equivalent means API list prices; subscription plans are not billed per token.',
    inputSchema: claudeCodeUsageSchema,
  },
  async (args) => reply(formatUsage(await claudeCodeUsage(args))),
);

server.registerTool(
  'harness_report',
  {
    title: 'Harness report',
    annotations: READ_ONLY,
    description: 'Tokens Claude Code loads before you type (skills, tools, MCP, CLAUDE.md, memory), their weekly cost and usage, and what to disable.',
    inputSchema: harnessReportSchema,
  },
  async (args) => reply(formatHarness(await harnessReport(args, t => tokenizer.countTokens(t)))),
);

server.registerTool(
  'session_waste',
  {
    title: 'Session waste',
    annotations: READ_ONLY,
    description: 'Wasted tokens in a Claude Code session: repeated reads and searches, huge tool results, error loops, unused MCP servers.',
    inputSchema: sessionWasteSchema,
  },
  async (args) => reply(formatWaste(await sessionWaste(args, t => tokenizer.countTokens(t)))),
);

server.registerTool(
  'claude_code_updates',
  {
    title: 'Claude Code updates',
    annotations: READ_ONLY_WEB,
    description: 'Claude Code releases since the installed version: items touching what you use, removed commands you type.',
    inputSchema: updatesSchema,
  },
  async (args) => reply(formatUpdates(await claudeCodeUpdates(args))),
);

server.registerTool(
  'next_command',
  {
    title: 'Next command',
    annotations: READ_ONLY_WEB,
    description: 'The one Claude Code command worth running next, with evidence from your logs.',
    inputSchema: nextSchema,
  },
  async (args) => reply(formatNext(await nextCommandFor(args, t => tokenizer.countTokens(t)))),
);

server.registerTool(
  'usage_report',
  {
    title: 'Usage report',
    annotations: READ_ONLY,
    description: 'Month or week trends from local agent logs: spend, cost per commit and PR, cache hit, waste, plan fit, next changes.',
    inputSchema: usageReportSchema,
  },
  async (args) => reply(formatReport(await usageReport({ ...args, changes: t => tokenizer.countTokens(t) }), false)),
);

server.registerTool(
  'usage_limits',
  {
    title: 'Usage limits',
    annotations: READ_ONLY,
    description: 'Usage-limit forecast per agent: used and reset (recorded), burn rate, time and turns left, alarm level, cheaper options.',
    inputSchema: {},
  },
  async () => ({ content: [{ type: 'text', text: formatLimits(await usageLimits(), false) }] }),
);

// ── Start ─────────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
const dispatch = transport.onmessage;
transport.onmessage = (...args: Parameters<NonNullable<typeof dispatch>>) => {
  const message = args[0];
  const m = message as { id?: string | number; method?: string; params?: { name?: unknown } };
  if (m.method === 'tools/call' && m.id !== undefined && typeof m.params?.name !== 'string') {
    void transport.send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Invalid params: tools/call needs a tool name' } });
    return;
  }
  dispatch?.(...args);
};
setTimeout(() => void usageReport({ changes: false, detect: false, git: false }).catch(() => undefined), 5000).unref();
console.error('[tokalator-mcp] Server ready');
