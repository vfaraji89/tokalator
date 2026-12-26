# Tokalator Claude Code plugin

Context, cost, harness weight and usage history for Claude Code, plus source-linked code maps. Reads your local logs and needs no API key. Nothing is sent from your machine; the update and next-command checks download Claude Code's public changelog and commands page.

Requires Claude Code, Node.js 20+ and Python 3.10+ (code maps only).

In Claude Code (2.1.275 or later), in the terminal or the app:

```text
/plugin install tokalator --marketplace vfaraji89/tokalator
```

To try a downloaded copy for one session: `claude --plugin-dir /absolute/path/to/claude-plugin`.

From a repository checkout, build the bundled server first: `pnpm --filter tokalator-mcp bundle`.

The hooks: SessionStart refreshes code maps where `/tokalator:refresh-context` has created them, and nowhere else. SessionEnd saves the session's counts to the Tokalog ledger in the background. Task routing (SessionStart and PreToolUse) does nothing until you run `/tokalator:route on` in a project. Check `/hooks` to verify them.

## Try it

- "How much did this project use this week, by branch?" runs the usage report.
- "What loads before I type, and what could I turn off?" lists skills, tools and MCP servers with their token cost.
- "Did this session waste tokens?" finds repeated reads, very large results and error loops.

## Commands

| Command | Shows |
| --- | --- |
| `/tokalator:usage [days] [branch\|pr\|model\|day]` | Requests, tokens and API-equivalent cost |
| `/tokalator:harness [days]` | Tokens loaded before you type, weekly cost, what to disable |
| `/tokalator:doctor` | Harness, top suggestions, waste, unpriced models, log health |
| `/tokalator:tokalog [recap \| ask <question>]` | Your week with a 20-week heatmap, a year recap image, or an answer from your history |
| `/tokalator-panel` | Opens a live panel beside the chat: totals, heatmap, tokens per prompt, model mix and top projects. It updates after each reply. Tested on Claude Code 2.1.355 |
| `/tokalator:statusline` | The settings.json snippet for the status line |
| `/tokalator:route [on \| off \| max <n> \| set <nature> <model>]` | Which kind of work goes to which model, and how many agents a prompt may start |
| `/tokalator:refresh-context` | Regenerates GLOSSARY.md and SITE-MAP.md |
| `/tokalator:code-review` | Refreshes code maps, then reviews changes against callers and tests |

The plugin bundles the Tokalator MCP server (`.mcp.json`), so Claude can also call `harness_report`, `session_waste`, `claude_code_usage`, `count_tokens`, `estimate_budget`, `preview_turn`, `list_models`, `claude_code_updates`, `next_command`, `usage_report` and `usage_limits` directly. Suggestions are never applied: commands show the settings key or file and you decide.

## Privacy

- Reads: Claude Code's session logs, settings, skills and memory files on your machine, only to count tokens, requests and tool calls.
- Saves: daily counts, model and tool names, project folder names and session ids in `~/.tokalog` and local cache folders. It never saves prompts, replies or file contents, builds no profile of you, and does not change Claude's memory.
- Sends: nothing about you. `claude_code_updates` and `next_command` download two public Claude Code pages at most once a day.
- Changes: `/tokalator:refresh-context` writes GLOSSARY.md and SITE-MAP.md, which are then refreshed at session start. `/tokalator:route` writes its settings file, and `/tokalator:tokalog recap` saves an image. Nothing else in your project is touched.

Full policy: https://tokalator.ai/privacy

## Task routing

`/tokalator:route on` makes Claude split a request by the nature of each part and send noisy parts to cheaper agents, so the main conversation stays small. Settings live in the project's `.claude/tokalator-route.json`:

| Nature | Default |
| --- | --- |
| search, mechanical | Agent on Haiku |
| build, decide | Main conversation |
| review | Agent on Opus |

Claude decides the nature. The hook then refuses an agent call with no nature, the wrong model, or past the limit (3 per prompt). It never approves a call, so permission prompts are unchanged. Specialized agents with their own type keep their own model and only count toward the limit.

## Tokalog 0.26

Claude Code deletes old transcripts. Tokalog keeps their daily counts in `~/.tokalog/ledger.json` (set `TOKALOG_HOME` to move it): tokens, prompts, cache hits, tool names, models, API-equivalent cost and project folder names. No prompt text, and nothing is sent anywhere. Delete the folder to erase it.

## Code maps

GLOSSARY.md lists declarations with purpose and source links. SITE-MAP.md lists modules, entries, imports, routes and hashes. Python uses AST; JS and TS are heuristic, so read source and tests to verify behavior.

```sh
python3 scripts/tokalator-generate .           # write
python3 scripts/tokalator-generate . --check   # exit 1 if missing or stale
python3 -m unittest discover -s tests -v   # tests
```

Ignored, hidden, dependency and build paths, symlinks and files over 1 MB are skipped.

## Support

Questions and bugs: https://github.com/vfaraji89/tokalator/issues. Security reports: https://github.com/vfaraji89/tokalator/security/advisories/new. If a number looks wrong, run `/tokalator:doctor` first: it lists unpriced models and log problems.

AGPL-3.0-or-later. Plugin reference: https://code.claude.com/docs/en/plugins-reference
