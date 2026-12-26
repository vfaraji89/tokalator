---
description: Show the settings.json snippet that turns on the Tokalator status line
---

Show the user this snippet for `~/.claude/settings.json` (user) or `.claude/settings.json` (project), exactly as written:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"${CLAUDE_PLUGIN_ROOT}/mcp/cli.mjs\" statusline"
  }
}
```

It prints one line: context used of the window with a bar, session cost, prompt cache, the plan limit closest to full, and compactions. Example: `● 212K/1M ██░░░░░░░░ 21% · $4.12 · cache 91%, 1 miss (last: tools changed) · 5h 62% · 2 compactions`. The dot turns red from 80% of the way to auto-compact. A cold cache shows the tokens the next request must rebuild. Once Tokalog has a ledger, today's counts follow: `⟳214 Σ22.6M ⇄96% ● 12d` (prompts, tokens, cache hit, streak in days).

For Tokalog alone, replace the command with `node "${CLAUDE_PLUGIN_ROOT}/mcp/tokalog.mjs" statusline` (add `--compact` for the short form).

Do not edit any settings file. The path points at this plugin version; after a plugin update, run this command again for the new path.
