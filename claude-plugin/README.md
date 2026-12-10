# Tokalator Claude Code plugin

Writes `GLOSSARY.md` (declarations, purpose, source links) and `SITE-MAP.md` (modules, entry points, imports,
routes) so agents find the right files first, and keeps them fresh with Claude Code hooks.
Runs locally: no model calls. Requires Python 3.10+ and Claude Code.

## Use

```sh
claude --plugin-dir /path/to/tokalator/claude-plugin
```

From a release archive, point `--plugin-dir` at the extracted folder instead.

| Command | What it does |
|---|---|
| `/tokalator-glossary:refresh-context` | Regenerate both files now |
| `/tokalator-glossary:code-review` | Refresh, then ask the agent for a review |

Map hooks (check them with `/hooks`): **SessionStart** refreshes; a prompt mentioning review refreshes first;
**Stop** refreshes after a completed turn (not after an interrupt). Use one installation per repository:
don't also enable a standalone copy of these hooks.

## Subagent briefing (prototype)

Subagents start with an empty context, and Explore and Plan skip CLAUDE.md. Two more hooks give each
subagent the part of the maps that matches its task: **PreToolUse** on the Agent tool saves the task's
search terms (not the prompt), and **SubagentStart** adds the matching files and declarations to the
subagent's context, up to 6,000 characters. Nothing is added when nothing matches. No model calls.

```sh
python3 claude-plugin/bin/tokalator-brief --root . --preview "find where invoices are totalled"
```

`TOKALATOR_BRIEFING=off` turns it off; `TOKALATOR_BRIEFING_CHARS` changes the cap. Design and benchmark
plan: [docs/proposals/subagent-briefing.md](../docs/proposals/subagent-briefing.md).

## Without Claude Code

```sh
python3 claude-plugin/bin/tokalator-generate .           # write the files
python3 claude-plugin/bin/tokalator-generate . --check   # exit 1 if missing or stale
```

Skipped: ignored untracked files, hidden paths, dependencies, build outputs, symlinks and files over 1 MB.
Python is parsed with its AST; JS/TS is heuristic, so read the source and tests to confirm behaviour.

## Test

```sh
python3 -m unittest discover -s claude-plugin/tests -v
```

## License

MIT (see [LICENSE](LICENSE)), unlike the rest of the repository. Plugin reference:
[code.claude.com/docs/en/plugins-reference](https://code.claude.com/docs/en/plugins-reference).
