---
description: Claude Code usage for this project, optionally grouped by branch, pr, model or day
argument-hint: "[days] [branch|pr|model|day]"
---

Call `mcp__plugin_tokalator_tokalator__claude_code_usage` with `project` set to the current working directory and `days` from $ARGUMENTS when given (default 7). If $ARGUMENTS names branch, pr, model or day, run `node "${CLAUDE_PLUGIN_ROOT}/mcp/cli.mjs" usage --by <that key> --days <days>` instead.

Show the tool output as is, in a code block. Add at most one line of your own, only if a number stands out. Costs are API list prices.
