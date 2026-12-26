<div align="center">

# Tokalator

**See what Claude Code spends, and when a session goes bad.**

Context, cache, usage limits, harness cost and usage history for Claude Code.

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/vfaraji89.tokalator?label=VS%20Code&color=e3120b)](https://marketplace.visualstudio.com/items?itemName=vfaraji89.tokalator)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/vfaraji89.tokalator?color=0a0a0b)](https://marketplace.visualstudio.com/items?itemName=vfaraji89.tokalator)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-0a0a0b)](LICENSE)
[![arXiv](https://img.shields.io/badge/arXiv-2604.08290-b31b1b)](https://arxiv.org/abs/2604.08290)

[Website](https://tokalator.ai) · [Install](https://marketplace.visualstudio.com/items?itemName=vfaraji89.tokalator) · [Try it in your browser](https://tokalator.ai/extension) · [Paper](https://arxiv.org/abs/2604.08290)

</div>

## What's here

| Folder | What it is |
| --- | --- |
| [`tokalator-extension-vs/`](tokalator-extension-vs) | The VS Code extension: Session, Harness and Tokalog tabs for Claude Code, plus Secure Workspace and workspace tools |
| [`claude-plugin/`](claude-plugin) | The Claude Code plugin: source-linked `GLOSSARY.md` and `SITE-MAP.md`, kept fresh by a hook once you create them, `/tokalator:tokalog`, and `/tokalator-panel`, a live usage panel beside the chat |
| [`tokalator-mcp/`](tokalator-mcp) | The MCP server and CLI: token counts, budgets, Claude Code usage and the `tokalog` ledger in your terminal |

## Quick start

**VS Code.** Install from the [Marketplace](https://marketplace.visualstudio.com/items?itemName=vfaraji89.tokalator), or paste into Quick Open:

```
ext install vfaraji89.tokalator
```

**Claude Code.** In the terminal or the app (2.1.275 or later):

```
/plugin install tokalator --marketplace vfaraji89/tokalator
```

Run `/tokalator:doctor`, `/tokalator:harness` or `/tokalator:usage`. `/tokalator:statusline` shows the status line setting. `/tokalator-panel` opens a live usage panel beside the chat; it is tested on Claude Code 2.1.355.

**GitHub Action.** Adds a usage and harness report to a job summary or PR comment after a Claude Code run. See [`action/README.md`](action/README.md).

**MCP server and CLI.** Build it, then register it with Claude Code:

```
cd tokalator-mcp && pnpm install && pnpm build
claude mcp add --transport stdio tokalator -- node "$PWD/build/index.js"
```

## Build from source

```
cd tokalator-extension-vs
pnpm install
pnpm test
pnpm package
```

## Why only Claude Code?

Each AI coding tool works differently and keeps changing. I use Claude Code myself, so I chose to follow one tool properly and make the experience better for people who use Claude Code like me.

The 4.20.0 VSIX on [Releases](https://github.com/vfaraji89/tokalator/releases) still reads Codex and Copilot. It gets no support or fixes.

## Contributing

Issues and pull requests are welcome. Please read [LICENSING.md](LICENSING.md) first. Security reports go through [SECURITY.md](SECURITY.md), not public issues.

## Author

Vahid Ay (Faraji), Istanbul. Also from the author: [Applied AI, Simplified](https://vfaraji89.github.io/applied-ai-simplified/), short docs on Claude and MCP, plain-language jargon and a map of the tools, for better AI coding.

## License

AGPL-3.0-or-later, with commercial licences available. "Tokalator" and its logo are trademarks of the copyright holder.
