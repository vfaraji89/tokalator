# Tokalator

**See what Claude Code spends, and when a session goes bad.** Context, cache, usage limits, harness cost and your own usage history, in the VS Code sidebar.

[Install](https://marketplace.visualstudio.com/items?itemName=vfaraji89.tokalator) · [Try it in your browser](https://tokalator.ai/extension) · [Changelog](https://github.com/vfaraji89/tokalator/blob/main/tokalator-extension-vs/CHANGELOG.md) · Free and open source (AGPL-3.0)

<img src="https://raw.githubusercontent.com/vfaraji89/tokalator/main/tokalator-extension-vs/media/readme/recap.png" alt="Tokalog year recap card with sample data" width="560">

Works with Claude Code in VS Code and in the terminal. It reads the session logs Claude Code already keeps on your machine, so there is nothing to set up.

## Three tabs

- **Session.** Context used, turns left, cache time left, five-hour and weekly limits, and what to look at now. Your recent sessions show what resuming costs against starting fresh. A session that is losing quality (repeated reads, error loops, compactions) is marked.
- **Harness.** The tokens every request carries before you type, by skill, tool, MCP server and instruction file, with uses and weekly cost. Suggestions open the right settings key. Nothing is changed for you.
- **Tokalog.** Your history and what to do about it: usage today, this week and this year, the one change worth making this week, a 20-week heatmap and streak, tokens per prompt, model mix and top projects. Ask it a question and Claude Code answers from your ledger. Tokalog 0.26 keeps the daily counts in `~/.tokalog` after Claude Code deletes its transcripts. `Tokalog: Save Year Recap` draws your year as one image, a ray for every day, and saves it as PNG or SVG.

## Also in the box

- **Next command.** The one Claude Code command worth running next, such as `/compact` before the window fills, with the evidence from your logs.
- **Claude Code updates.** The releases since yours that touch what you use, and removed commands you still type.
- **Model advice.** A cheaper model or effort for a task type, when your own history shows it succeeds as often.
- **Memory list.** Every file Claude Code loads for this workspace, with its token count. Click to edit.
- **Open files.** The estimated tokens of every open file, largest first.
- **Secure Workspace.** Finds secret files and risky Claude Code settings, fixes the gaps, then verifies.
- **Workspace tools.** Claude Code writes your instructions, checks skill, code maps and handoff note from facts Tokalator reads in the repository. Tokalator then checks every path and command.
- **Check instructions, hide large files.** Finds stale paths and duplicate lines, and adds deny rules for lockfiles and build output you pick.
- **Hooks and tool use (beta).** See, check, pause and remove hooks across all settings scopes.

No AI slop: numbers come from your logs, estimates are marked, and files Claude Code writes are checked against your repo.

Costs are **API-equivalent**: what the tokens would cost at API list prices. Claude subscriptions are not billed per token, so set `tokalator.costDisplay` to `tokens` to hide dollar amounts.

## Privacy

- Your code, prompts, file names and paths never leave your machine.
- Default network requests are plain downloads that send nothing about you: the public pricing catalog, and once a day the public Claude Code changelog and commands page (`tokalator.claudeCodeUpdates`).
- The Tokalog ledger in `~/.tokalog` holds daily counts, model and tool names and project folder names. No prompt text. Delete the folder to erase it.
- Telemetry is **off by default**. When enabled it sends anonymous daily counts only. Show, export or delete it any time from the Command Palette.
- Details: [tokalator.ai/privacy](https://tokalator.ai/privacy#telemetry)

## Settings

| Setting | Default | |
| --- | --- | --- |
| `tokalator.claudeCode.enabled` | `true` | Read Claude Code session logs |
| `tokalator.costDisplay` | `dollars` | Show usage as dollars, tokens or both |
| `tokalator.agent` | `ask` | Where Claude Code opens for workspace tools |
| `tokalator.model` | `claude-opus-5-6` | Fallback model when none is detected |
| `tokalator.telemetry.enabled` | `false` | Opt-in anonymous usage counts |

## Why only Claude Code?

Each AI coding tool works differently and keeps changing. I use Claude Code myself, so I chose to follow one tool properly and make the experience better for people who use Claude Code like me.

The 4.20.0 VSIX on [GitHub Releases](https://github.com/vfaraji89/tokalator/releases) still reads Codex and Copilot. It gets no support or fixes.

## Also from the author

[Applied AI, Simplified](https://vfaraji89.github.io/applied-ai-simplified/): how Claude and MCP work in short animated docs, the jargon in plain words, and a map of applied AI tools.

More about Tokalator, with free token and pricing tools in the browser: [tokalator.ai](https://tokalator.ai).

## Feedback

Run **Tokalator: Send Feedback** or [open an issue](https://github.com/vfaraji89/tokalator/issues).

## License

AGPL-3.0-or-later. Commercial licences are available from the copyright holder. "Tokalator" and its logo are trademarks of the copyright holder.
