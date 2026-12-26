# tokalator-mcp

Token counts, context budget and Claude Code usage, as an MCP server and a CLI. Claude Code is the only supported agent.

Token counts use the published Claude 2 tokenizer: approximate for current Claude models, which count the same text as roughly 1.0 to 1.35 times as many tokens.

**Requires:** Node.js 18+

---

## Build

```bash
cd tokalator-mcp
pnpm install
pnpm build
```

---

## CLI

### Install globally

```bash
cd tokalator-mcp
npm install -g .
```

### Usage

```bash
# Count tokens in files or text
tokalator count src/main.ts
tokalator count --model claude-sonnet-5-5 src/index.ts src/utils.ts
tokalator count --text "your prompt here"

# Budget breakdown: files, system overhead, conversation, output reserve
tokalator budget src/index.ts src/utils.ts
tokalator budget --model claude-haiku-5-5 --turns 10 --instructions 2 src/**/*.ts

# Preview the next turn
tokalator preview 42000
tokalator preview --model claude-sonnet-5-5 18000

# Claude Code usage from local session logs
tokalator usage --days 30
tokalator usage --all --watch
tokalator usage --by branch      # or pr, model, day

# What loads before you type, waste, and one-screen health
tokalator harness
tokalator waste
tokalator doctor

# Model and effort advice from your own history
tokalator advise --all

# Claude Code releases since yours that touch what you use, and the next command to try
tokalator updates
tokalator next
# Month or week trends: spend, cost per commit and PR, cache, waste, plan fit, next changes
tokalator report
tokalator report --week --github --budget 300
# Rollups and advisor aggregates are cached in ~/.cache/tokalator, so repeat runs read only changed logs

# Usage-limit forecast from the status line's rate_limits
tokalator limits

# Claude Code status line (reads its JSON on stdin)
tokalator statusline

# Models this server knows
tokalator models
```

### Tokalog

`tokalog` keeps daily totals of your Claude Code use in `~/.tokalog` after Claude Code deletes its transcripts. It stores counts, sums and project folder names, never prompts.

```bash
tokalog                 # report; --json for data
tokalog recap --out recap.svg
tokalog sync
```

### Options

| Option | Description | Default |
|---|---|---|
| `--model <id>` | Claude model ID; unknown ids return an error | `claude-opus-5-6` |
| `--turns <n>` | Chat turns so far (for budget overhead) | `0` |
| `--instructions <n>` | Instruction files attached | `0` |
| `--text "<text>"` | Count tokens in a string instead of a file | none |
| `--days <n>` | Days to include (`usage` 7, `harness` and `doctor` 14, `advise` 30) | see left |
| `--all` | `usage`: every project, not just the current directory | off |
| `--project <dir>` | `usage`: a specific project directory | current directory |
| `--watch` | `usage`: refresh every 5 seconds | off |
| `--json` | `usage`, `harness`, `waste`, `doctor`, `advise`, `updates`, `next`: JSON output | off |
| `--by <key>` | `usage`: group by `branch`, `pr`, `model` or `day` | none |
| `--session <id>` | `waste`: session id or prefix | latest |
| `--subscription` | `advise`: savings as share of usage, not dollars | off |
| `--month`, `--week`, `--offset <n>` | `report`: period and how many periods back | `--month`, `0` |
| `--github`, `--no-git` | `report`: count merged PRs with `gh`; skip `git log` commits | off, on |
| `--budget <usd>`, `--plan claude=<id>` | `report`: monthly budget; plan override, for example `claude=max` | none, detected |
| `--observed`, `--no-detect` | `report`: also use undocumented local plan fields; skip plan detection (`claude auth status`) | off, on |
| `--no-changes` | `report`: skip the next-changes list | on |

### Status line

```json
{ "statusLine": { "type": "command", "command": "tokalator statusline" } }
```

Shows `● 212K/1M ██░░░░░░░░ 21% · $4.12 · cache 91% · 2 compactions`, using only the fields Claude Code sends; compactions are counted from the transcript incrementally. When Claude Code sends `rate_limits` (Pro and Max plans), the current five-hour and seven-day use and each day's peak are saved to `~/.cache/tokalator/limits.json` for `tokalator report` and the extension.

---

## MCP Server (Claude Code)

The Claude Code plugin (`claude-plugin/`) registers the server through its `.mcp.json`.

### Manual registration

```bash
claude mcp add --transport stdio tokalator -- node /path/to/tokalator-mcp/build/index.js
```

### Tools exposed

| Tool | Description |
|---|---|
| `count_tokens` | Count tokens in text or a file |
| `estimate_budget` | Budget breakdown for a list of files |
| `preview_turn` | Next-turn usage and turns remaining |
| `list_models` | Claude models with context window and max output |
| `claude_code_usage` | Turns, tokens, cache hits and API-equivalent cost from local Claude Code logs |
| `harness_report` | Tokens loaded before you type, their weekly cost, and what to disable |
| `session_waste` | Repeated reads, huge tool results, error loops and idle MCP servers |
| `claude_code_updates` | Claude Code releases since yours, the items that touch what you use, and removed commands you still type |
| `next_command` | The one Claude Code command worth running next, with the evidence from your logs |
| `usage_report` | Month or week trends, ROI proxies, plan fit and the next changes |
| `usage_limits` | Five-hour and weekly limit forecast with time and turns left |

### Verify in Claude Code

```
/mcp
```

The `tokalator` server should appear as connected.

---

## Models

Generated from `tokalator-extension-vs/models.json` (prices checked 2026-12-26). `tokalator models` prints the live list.

| Model | Context | Max output | Input / output per MTok |
|---|---|---|---|
| `claude-fable-5-2` | 1M | 128K | $8 / $40 |
| `claude-mythos-5-2` | 1M | 128K | $8 / $40 |
| `claude-fable-5-1` | 1M | 128K | $10 / $50 |
| `claude-mythos-5-1` | 1M | 128K | $10 / $50 |
| `claude-fable-5` | 1M | 128K | $10 / $50 |
| `claude-mythos-5` | 1M | 128K | $10 / $50 |
| `claude-opus-5-6` | 1M | 128K | $4 / $20 |
| `claude-opus-5-5` | 1M | 128K | $4 / $20 |
| `claude-opus-5` | 1M | 128K | $5 / $25 |
| `claude-opus-4.8` | 1M | 128K | $5 / $25 |
| `claude-opus-4.7` | 1M | 128K | $5 / $25 |
| `claude-opus-4.6` | 1M | 128K | $5 / $25 |
| `claude-opus-4.5` | 200K | 64K | $5 / $25 |
| `claude-sonnet-5-6` | 1M | 128K | $2 / $10 |
| `claude-sonnet-5-5` | 1M | 128K | $2 / $10 |
| `claude-sonnet-5` | 1M | 128K | $2 / $10 |
| `claude-sonnet-4.6` | 1M | 128K | $3 / $15 |
| `claude-sonnet-4.5` | 200K | 64K | $3 / $15 |
| `claude-haiku-5-5` | 1M | 128K | $0.10 / $0.50 (over 100K prompt: $0.50 / $2.50) |
| `claude-haiku-4.5` | 200K | 64K | $1 / $5 |
