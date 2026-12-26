---
description: Your Claude Code week and year, a recap image, or an answer from your own usage history
argument-hint: "[recap | ask <question>]"
---

Read $ARGUMENTS and do one of these:

- Empty: run `node "${CLAUDE_PLUGIN_ROOT}/mcp/tokalog.mjs"` and show the output as is, in a code block.
- `recap`: run `node "${CLAUDE_PLUGIN_ROOT}/mcp/tokalog.mjs" recap` and give the saved file's path. The image holds counts only, no project names.
- `ask <question>`, or any other question: run `node "${CLAUDE_PLUGIN_ROOT}/mcp/tokalog.mjs" --json` and answer in at most three sentences, using only numbers from that output. If the output does not hold the answer, say so.

Costs in the output are API list prices, not what a subscription charges. Do not edit any files.
