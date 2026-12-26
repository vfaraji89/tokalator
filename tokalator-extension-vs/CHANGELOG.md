# Changelog

## 4.26.0 (2026-12-26)

Tokalator now follows Claude Code only: one tool, followed properly, for people who use it every day. This is the first Marketplace release after 4.2.0, so it also includes everything listed under 4.20.0 below, apart from the Codex and Copilot parts.

### Changed

- The dashboard, status bar, alerts and workspace tools read and serve Claude Code only. The Session tab opens straight on your current session, with no agent chips.
- Insights and Tokalog are one tab, Tokalog, in a new layout: usage by day, week and year, the insight of the week, the heatmap and streak, tokens per prompt, model mix, top projects, questions you can ask, and the year recap. Usage limits moved to the Session tab.
- The year recap shows the whole year as a wheel: a ray for every day, a ring of months, the longest streak, the busiest day, the main model and your totals. It opens in a tab where you save it as PNG or SVG. In December it has a Christmas tree.
- The main number of each tab sits in Tokalator's wooden abacus frame.
- Session and Harness use the same flat layout as Tokalog: plain headings with a line between sections, one style for bars, legends and switches, model names instead of ids, and room for long titles in a narrow sidebar.
- Plugin: `/tokalator:route` sets which kind of work goes to which model and how many agents a prompt may start, per project. Hooks enforce it. Off until you turn it on.
- Plugin: `/tokalator-panel` opens a live panel beside the chat in the Claude Code app, in the style of the Tokalog tab: totals for the day, week and year, the 20-week heatmap, tokens per prompt, model mix and top projects. It updates after each reply.
- Plugin: the license is now AGPL-3.0-or-later, like the rest of Tokalator, because the plugin includes the AGPL server. Copies published before 4.26.0 stay under MIT.
- Plugin: its scripts moved from `bin/` to `scripts/`, the 11 server tools have titles and read-only labels, and the README states what is read, saved and sent.
- `tokalator.agent` chooses where Claude Code opens when it writes files: a terminal or its VS Code panel.
- Write Agent Instructions, Check Agent Instructions and the memory list cover the files Claude Code loads. The checks skill is written to `.claude/skills` only.
- The model catalog in the extension lists Claude models only. A remote catalog update cannot add others.
- The download is smaller: the OpenAI tokenizer is gone.
- The dashboard footer links to tokalator.ai and to Applied AI, Simplified, also from the author.

### Fixed

- With `tokalator.costDisplay` set to `tokens`, no dollar amount is shown on any tab. Harness costs, model prices and resume estimates used to stay.
- Hook checks match the current Claude Code documentation: seven newer events such as `PostToolBatch` and `Interrupt` are known, a hook narrowed with `if` is not called unmatched, scripts passed in `args` are checked, `mcp_tool` hooks show their tool, and a hook defined twice is reported as running once.
- Per-turn costs and suggested savings price 1-hour cache writes at the 1-hour rate. They used the lower 5-minute rate, while totals were already right. The first refresh reads your sessions once more to correct saved numbers.
- The tokens loaded before you type are right for sessions that used subagents. A subagent's smaller tool list used to replace the main one, so they read about half.
- A downloaded price list older than the one in the extension is ignored. A saved copy from an earlier version used to bring old prices back after an update.
- Prompt counts include messages typed while Claude is working and leave out compaction summaries.
- A turn ends at its last message. It used to run until your next prompt, so a pause could turn a short task into a "long run" in model advice.
- The cost check against Claude Code compares the same stretch of the session.
- Status line: the percentage matches the tokens beside it. Since 2.1.336 Claude Code measures its own percentage against the auto-compact window; the dot turns red from 80% of that. It now also shows a cold cache with the tokens to rebuild, cache misses with their cause, and the plan limit closest to full.
- `doctor` says how many sessions suggestions still need, as `harness` does. It used to say "None".
- `updates` and `next` work when their cache folder cannot be written. `usage` groups by repository, not by subfolder or worktree.
- The dot in the sessions list is round again. It was stretched across the row.
- A session in a git worktree is listed under its repository, not the worktree's folder name.
- Plugin: the bundled MCP server starts. It crashed on launch, so its tools were missing in Claude Code.
- Plugin: `/tokalator:doctor` runs. It passed an empty project folder and stopped with an error.
- Plugin: `/tokalator:route max` and `set` save a setting without turning routing on, and a damaged settings file gives a short message instead of a stack trace.
- Usage and harness reports run from a subfolder find the logs of the nearest parent folder. When nothing is found, they name the folder searched and folders with recent logs.
- `/tokalator:tokalog` shows its report when the ledger cannot be saved, as in a sandboxed session.
- Plugin: the SessionStart hook refreshes `GLOSSARY.md` and `SITE-MAP.md` only where `/tokalator:refresh-context` has created them. It used to write both into every folder you opened, and could replace files of the same name that you wrote.
- A transcript that cannot be read is tried again on the next sync. It used to be skipped until it changed.
- Status lines running in parallel cannot damage the saved plan limits, and that file is readable by you only.

### Removed

- The `@tokalator` chat commands. They ran in VS Code's own chat, not in Claude Code. The dashboard and the Command Palette do the same jobs.
- Tab relevance scores, pinned files and the button that closed low-relevance tabs. Claude Code does not read your open tabs, so the score said nothing about its context. Open files are now listed by estimated tokens, largest first.
- Commands `Tokalator: Optimize`, `Pin File`, `Unpin File` and `Clear All Pinned Files`, and the setting `tokalator.relevanceThreshold`.
- Codex, Copilot Chat and Copilot CLI usage, their limits and plans, and the All tab.
- Commands `Tokalator: Compare Agents` and `Tokalator: Set Copilot Billing Token`.
- Settings `tokalator.agents.*`, `tokalator.trends.*`, `tokalator.plan.*` and `tokalator.plans.*`. Leftover values in your settings are ignored.
- The Copilot instructions file that Secure Workspace used to add. An existing one is left alone.
- CLI: `--copilot-billing`, and `--plan` for anything but `claude=`.

Still need Codex or Copilot? The 4.20.0 VSIX on [GitHub Releases](https://github.com/vfaraji89/tokalator/releases) reads them. It is not supported.

## 4.20.0 (2026-12-26)

Download only, from GitHub Releases. This is the last build that reads Codex and Copilot. It is not on the Marketplace and gets no fixes. Use 4.26 for Claude Code.

### Fixed

- Dashboard text follows your VS Code font size, in the sidebar and in the editor tab. At the default size nothing is smaller than about 11px.
- Secure Workspace:
  - `Read(./.env)` counts as covering only the top folder, not every nested `.env`.
  - A rule starting with a single `/` in `~/.claude/settings.json` points into `~/.claude/`, as in Claude Code, not into the project. Rules written as `//...` or `~/...` now count as coverage, and deny rules in managed settings are read.
  - On Windows, nested secret files that git ignores are no longer reported as not ignored.
  - Apply All adds `.env*` to `.gitignore` even when a line such as `.env*.local` is already there, keeps `!.env.example` after it, and adds the secret file types it detected but never added (`.htpasswd`, `.netrc`, `secrets.yml`, `secrets.yaml`, `*.keystore`, `*.jks`).
  - `@tokalator /secure` no longer says the workspace is protected across all AI agents. It says what deny rules leave open (environment variables, and commands such as `grep -r` that read files without naming them) and how to close it on your platform.

### Added

- New dashboard: Session, Harness and Insights tabs. Session lists your recent Claude Code sessions with context used, cache time left and what resuming costs against starting fresh, and marks a session that is losing quality (repeated reads, error loops, compactions).
- Insights tab and Tokalog 0.26: a ledger in `~/.tokalog` that keeps daily counts after Claude Code deletes its transcripts, with a 20-week heatmap, streak, tokens per prompt, model mix and top projects. No prompt text is stored.
- `Tokalog: Save Year Recap`: your year as an SVG image, without project names.
- Claude Opus 5.6 and Claude Sonnet 5.6 in the model catalog.
- Workspace tools send the work to your own agent instead of filling a template. `tokalator.agent` picks Claude Code (terminal or panel), Codex, Copilot Chat or a VS Code language model. Tokalator gathers the facts, sends the prompt, then checks paths, commands and token count in the written files, with an Ask AI to fix action.
- `Tokalator: Write Handoff Note`, also on the usage limit alert: goal, files, decisions, open todos and last commands from the last Claude Code session. Tokens, keys and passwords are removed.
- `Tokalator: Check Agent Instructions`: tokens each agent loads per session, stale paths, commands and imports, duplicate lines, and the wrong package manager.
- `Tokalator: Hide Large Files from Agents`: adds Claude Code deny rules and VS Code search exclusions for the lockfiles, build output and large files you pick.
- Next command: the Session findings start with the one Claude Code command worth running next (`/compact`, `/clear`, `/btw`, `/branch`, `/fork`, `/recap`, `/mcp disable`, `/memory`, `/autocompact`, `/fewer-permission-prompts`, `/effort low`), with the numbers behind it, a Copy chip and dismiss. Each rule fires only on evidence from your own logs and only when your installed Claude Code has the command. MCP and memory findings get the same copy chip.
- Claude Code update frame on the Session tab: installed and latest version, `claude update` to copy, up to three changes that touch the tools, MCP servers, hooks, skills, commands and models you use, and a warning for removed commands you still type. The public changelog and commands page are downloaded at most once a day; `tokalator.claudeCodeUpdates` turns it off.
- CLI `tokalator updates` and `tokalator next`, a `↑ <version>` status line segment read from the local cache, and MCP tools `claude_code_updates` and `next_command`.
- Critical Claude Code security checks in Secure Workspace. Failing checks and their fix appear in its result, in Show Details and in `@tokalator /secure`, and the dashboard shows how many to fix. The checks:
  - `Read` deny rules cover `.env` and `.env.*`.
  - No secret-looking values in `.claude/settings.json` (`env` included) or `.mcp.json`. Only the key is named, never the value.
  - git ignores `.env` files and does not track `.claude/settings.local.json`.
  - `bypassPermissions` is not the default mode in any settings file.
  - No allow rule for every command (`Bash`, `Bash(*)`), and runners such as `Bash(git *)`, `Bash(npx *)` or `Bash(docker exec *)` name the subcommand.
  - Secret environment variables, by name only, are hidden from Bash with `sandbox.credentials.envVars` (not on native Windows, which has no sandbox) or `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`.
  - The sandbox is on. On macOS and Linux it suggests `/sandbox` (Linux needs `bubblewrap` and `socat` first). Native Windows has no sandbox, so it suggests running Claude Code in WSL2.
  - No `.claudeignore` (Claude Code ignores it), no user path rules with a single leading `/`, no `enableAllProjectMcpServers`, and no sandbox access to every Unix socket or to `docker.sock`.

### Changed

- Faster: instruction files are counted once and recounted only when one is added or removed; Codex and Copilot CLI logs are read from where the last read stopped; files over 100 KB are recounted after edits settle; files over 1 MB use a sampled count, marked "(sampled)".
- Security checks run git in the background instead of blocking the editor.
- The extension bundle is 281 KB instead of 3.4 MB; tokenizer data loads on first use.
- `tokalator.autoRefreshInterval` defaults to 15 seconds and cannot go below 5 seconds.
- The status bar follows agent sessions while the dashboard is closed.
- Each agent has its own bead wherever it is named (dashboard chips, header, Today rows, status bar tooltip, CLI): orange Claude Code, pearl Codex, green Copilot.
- Claude Code logs are read only for the workspace and its subfolders, never a sibling folder with a similar name.

### Removed

- Template output for agent instructions, the checks skill and code maps. `/settings-gen`, `/skill-gen` and `/codemap` now send a prompt to your agent, with `apply`.
- Price Watch (`Tokalator: Price Watch Report`, `@tokalator /pricewatch` and its dashboard row). Prices still come from the dated catalog, and Refresh Pricing Catalog still updates it.
- Dependency Check (beta) and `tokalator.dependencyCheck.auto`. It repeated what `pnpm audit`, `npm audit` and Dependabot already report, missed most packages in pnpm 11 lockfiles (which hold two YAML documents), and did nothing for agent context. No package names are sent anywhere now.
- The `tokalator.enableSessionLogging` research setting.
- The `Tokalator: Take the 1-Minute Survey` command. Feedback stays.
- The OpenCode reader, which was never enabled.

## 4.2.0 (2026-10-10)

### Fixed

- Turns no longer stay at 0 while you use Claude Code, Copilot or Codex: the turn pill, Turn Analytics and Context Growth use the followed agent's session.
- The budget meter shows the followed agent's real context and window instead of the open-files estimate, labels the estimate when no agent session is available, and says when a model's window is unknown. On the All tab it follows the most recent agent.
- Claude Code usage only counts sessions from the open workspace, not sibling projects in the same folder.
- A model picked by hand stays for 30 minutes and is labelled "Chosen by you". Automatic switches no longer change the global setting, so other VS Code windows keep their own model.
- Picking the same agent again re-focuses it.
- `@tokalator` turn counts resync with chat history, and reset starts from the current history.
- `tokalator.relevanceThreshold`, `tokalator.autoRefreshInterval` and `tokalator.enableSessionLogging` apply without a reload. File watchers follow workspace folder changes.
- Generated files keep blank lines between sections and end with a newline; the SKILL.md preview no longer breaks its code block.
- Telemetry reports today's cache hit rate and CLI and VS Code split instead of all-time values. Delete keeps the anonymous ID until the server confirms, so a failed delete can be retried.

### Added

- All tab: every active agent side by side in the sidebar, with today's usage, turns today, context used, model and a live marker. `Tokalator: Compare Agents` opens it, also from the sidebar title bar.
- `Tokalator: Get Started`: a five-step walkthrough (open the sidebar, tokens or dollars, compare agents, secure the workspace, code maps).
- `Tokalator: Open Dashboard in Editor`: the dashboard as an editor tab you can pin, split or move to another window. It stays in sync with the sidebar.
- Session facts: context used and turns left at current growth, subagent share, output including thinking, input served from cache, and tokens in the last 5 hours across agents with the change from the 5 hours before. Measured from the logs only; no advice.
- Agent memory and instructions: the files each agent loads for this workspace (CLAUDE.md files from the project, parent folders and home, Claude Code memory, subagents, commands, skills and settings; AGENTS.md and Codex config; Copilot instructions and prompts), with scope, when they load and their token count. Click a file to open and edit it. MCP servers are counted by name only. Everything is read locally; nothing is uploaded.
- Context Breakdown for the followed agent, next to the open-files estimate.
- Pin to your agent: pinning a file also adds it to your agent's next message, through that agent's own command (Claude Code @-mention of the whole file, Copilot Chat Add File to Chat, Codex Add File to Codex Thread). Claude Code is used when no agent tab is selected, and Claude Code opens if it is not already. `Tokalator: Pin File` and `Tokalator: Unpin File` are on the editor tab and Explorer right-click menus.
- Pinned files that are no longer open are listed under Files and can be unpinned there. The pin button is now a pin icon.
- The status bar shows the followed agent's real context (for example `Tokalator 182K / 1M · Claude Code`) and opens the dashboard. Without a recent agent session it says it is an open-files estimate.
- Supported by Kariyer.net chip in the dashboard header.
- Workspace tools work by click, without VS Code chat:
  - Agent Instructions creates `AGENTS.md` from your project files (package manager and scripts, Python, Go, Rust, Makefile, TypeScript strictness, test and lint tools, folders) and a `CLAUDE.md` that imports it. Codex and VS Code Copilot read `AGENTS.md` directly, so no duplicate Copilot file is written.
  - Checks Skill writes a SKILL.md that runs your type check, lint, tests and build in order, to `.agents/skills` (Codex, VS Code) and `.claude/skills` (Claude Code).
  - Price Watch opens a report that prices each rate change on your agents' last 7 days of tokens.
  - Secure Workspace has a Show Details report and says what Codex can and cannot block.
  - Existing files are never overwritten. The same generators back `/settings-gen` and `/skill-gen`.
- The header icon replays the abacus, calculator and Tokalator mark every 5 minutes while visible (off with reduced motion).

### Beta

These work and are tested, and may change as we hear how people use them.

- Dependency Check: reads every lockfile in the workspace (npm, pnpm, yarn, bun, uv, poetry, Pipfile, pinned requirements, go.mod, Cargo, Gemfile, composer), finds known vulnerabilities through OSV.dev with the lowest fixed version, lists outdated direct dependencies from each registry, and checks Node.js, Python, Go, Ruby and PHP against endoflife.date. Safe update commands run in a visible terminal only after you pick one; nothing is force-applied. Runs when you click it, or once a day with `tokalator.dependencyCheck.auto` (off by default).
- Claude Code hooks: every hook from managed, user, project and local settings in one list, with checks for unknown events, old tool names in matchers, matchers that run on every tool call, relative or missing scripts, scripts that are not executable, unquoted paths, inline secrets, download-and-run commands and duplicates across scopes. Click a hook to open it, remove one with confirmation, or pause all hooks for yourself (`disableAllHooks` in settings.local.json). Review hooks opens a report with good practice.
- What Claude Code runs: tool calls, command-line programs (names and subcommands only, never arguments), MCP servers and hook outputs from the last 7 days of sessions in this workspace.

## 4.1.2 (2026-10-10)

### Added

- Agent usage for more than Claude Code. The usage card now has a tab for each coding agent active in the workspace in the last 7 days:
  - GitHub Copilot Chat, from the session files VS Code keeps for the workspace. Uses the token counts VS Code recorded and estimates the rest, and shows the estimated share.
  - GitHub Copilot CLI, from its local session logs, including premium requests.
  - OpenAI Codex CLI, from its local session logs (respects `CODEX_HOME`).
  Settings: `tokalator.agents.copilot.enabled`, `tokalator.agents.codex.enabled`. Everything is read on your machine; nothing is uploaded.
- Usage as tokens or dollars. `tokalator.costDisplay` and a $ / Tokens / Both toggle on the usage card. Tokens mode hides every dollar amount and shows tokens, context windows and cache share instead, for Claude, Copilot and ChatGPT subscribers who are not billed per token.
- Tabs match what you have: an agent gets a tab while its extension is installed (Claude Code, Copilot Chat, Codex) or while you use it from a CLI. Uninstalling an extension removes its tab right away, even when VS Code was closed at the time; using that agent's CLI later brings the tab back. Copilot Chat hides when VS Code's AI features are turned off.
- The usage card follows you: it switches to an agent as soon as that agent writes new activity (file watchers, about a second), or when you focus a Claude Code editor tab or a terminal running Claude Code, Codex or the Copilot CLI. Picking a tab also switches the active model to that agent's model.
- `Tokalator: Take the 1-Minute Survey`: six fixed-choice, anonymous questions (role, team size, agents, billing, biggest pain, interest in team insights). Sent only with telemetry consent; every question can be skipped.
- Extension API: `setCompanionBadge` lets a companion extension show one small status chip in the dashboard header.
- New Marketplace, activity bar and dashboard icon: the Tokalator sidebar mark, with a short abacus-to-Tokalator intro.

### Fixed

- The active model now follows the coding agent you used most recently (for example Claude Opus 5.5 in Claude Code) instead of staying on the settings fallback, so context window and turn costs use the right model. The model card says where the model came from.

## 4.1.1 (2026-10-10)

### Added

- Claude Code tracking. Reads Claude Code session logs (CLI and VS Code extension) for the open workspace and shows today's turns, requests, cache hit rate, last-session tokens, the CLI and VS Code split, and API-equivalent cost. Refreshes every 15 seconds while the sidebar is visible; no chat mention needed. Setting: `tokalator.claudeCode.enabled`.
- Turn Analytics and Context Growth fall back to Claude Code turns when there are no `@tokalator` turns.
- Models: Claude Opus 5.5, Sonnet 5.5, Haiku 5.5, Mythos 5.1, Mythos 5, Opus 4.5; GPT-6 Astra, GPT-6.1 Sol, GPT-6 Luna; Gemini 3.8 Flash. The default model is Claude Opus 5.5.
- Long-context pricing: input rates switch above provider thresholds (Claude Haiku 5.5 above 100K, GPT-5.4 and later above 272K, Gemini 3.1 Pro and 2.5 Pro above 200K).
- Opt-in telemetry, off by default and gated by VS Code's telemetry setting, with Show, Export, and Delete commands. See tokalator.ai/privacy.
- Code maps: `Tokalator: Generate Code Maps`, `/codemap`, and a dashboard button write `GLOSSARY.md` (declarations with source links) and `SITE-MAP.md` (packages, modules, routes, imports) locally, with no model calls.
- `Tokalator: Send Feedback` and an occasional, dismissible feedback question.
- Price Watch button and a pricing catalog footer with refresh in the dashboard.
- Secure Workspace checks each secret file against Claude Code deny rules (project, local, and user settings), VS Code search exclusion, and git ignore rules (via `git check-ignore`), shows the result in the dashboard, explains gaps in a dialog, and verifies again after applying. It stays quiet when a workspace has no secret files.

### Changed

- Dashboard: sections update in place without flicker, values animate, sections collapse and remember their state, toasts confirm actions, single click opens a file, every action works from the keyboard, and motion respects reduced-motion settings.
- Prices corrected against provider pages: GPT-5.6 Sol, Terra, and Luna; Gemini 3.6 Flash; context windows for GPT-5.5, GPT-5.4, GPT-5.4 mini and nano, and GPT-5.3-Codex.
- Gemini 3.1 Pro and Gemini 3 Flash use their official preview IDs. Gemini 3.7 Flash is removed; Google routes it to Gemini 3.8 Flash.
- Remote catalog sync keeps the featured model list.
- `/skill-gen` writes a valid Agent Skill (lowercase name, what-and-when description, real commands) to `.claude/skills/<name>/SKILL.md`, or `.agents/skills/` with `apply agents`.
- `/settings-gen` generates `AGENTS.md`, a `CLAUDE.md` that imports it, and `.github/copilot-instructions.md`, and reports skills, custom agents, prompt files, Cursor rules, GEMINI.md, and MCP configs.
- `/instructions` recognizes `CLAUDE.local.md`, `AGENTS.override.md`, `GEMINI.md`, `.claude/rules`, and `.cursor/rules/*.mdc`.
- Secure Workspace writes `search.exclude` (documented, keeps files visible in the Explorer) instead of `chat.excludeFilePatterns`, and only `Read()` deny rules; earlier `Grep()` rules are removed.

### Fixed

- Turns remaining and next-turn estimates now use context growth per turn instead of the full input of each turn.
- Health notes and the tokenizer label are escaped in the dashboard.

## 4.1.0

### Changed

- Tokalator Pro is merged into the open-source extension. Every feature is free, and the dashboard badge reads OPEN SOURCE.
- New calculator icon and activity bar icon.
- Turn cost is an input-only estimate. Output tokens and cache hits are not observable from the editor, so they are no longer priced.

### Removed

- Enterprise features: `/team`, `/skills`, `/audit`, the API key and dashboard commands, license tiers, and telemetry sync.
- The GitHub AI Credits tracker and `/credits`, which counted Tokalator's own commands rather than Copilot usage.
- `/terminology-gen` and the Generate Glossary button, which pointed to a generator that did not exist and showed unmeasured savings.
- Unused settings: `licenseTier`, `teamId`, `apiEndpoint`, `copilotPlan`, `contextRotWarningTurns`.

### Fixed

- Default `windowSize` of 0 produced a 0-token capacity and a permanent 100% critical state.
- Secure Workspace overwrote `.claude/settings.json` and `.vscode/settings.json` when they could not be parsed.
- The dashboard inserted file names, model labels, catalog data, and errors into HTML without escaping. The CSP now adds `form-action` and `base-uri`, and the nonce uses `crypto`.
- Detected-model chips rendered "undefined" and could save it as the model setting.
- Emoji removed from chat output and dashboard buttons.

## 3.1.7 — 2026-05-31

### Added

- **Generate Glossary** -- new `/terminology-gen` chat command scans the workspace's Markdown docs for terminology sources, measures their real token cost, and estimates glossary compression potential.
- **Feature panel** in sidebar dashboard with Generate Glossary (free), plus locked Pro feature previews (Secure Workspace, SKILL.md, AI Settings) linking to [tokalator.ai](https://tokalator.ai).
- **Collapsible price compare** with "vs Current" savings column showing cost delta against your active model.
- **Context Engineering stats** panel: context-window % used, turns-to-rot, measured tokens/turn growth, and estimated turns left.

### Changed

- Dashboard redesigned to match Tokalator Pro layout: animated calculator SVG icon, "FREE" badge, compact card-based sections, pills stats row.
- Model is now auto-detected from the active Copilot chat model; the manual model dropdown was removed.
- Cost box relabeled **API Cost Simulation**. Next-turn and turns-left projections render only from measured turn history (no fabricated defaults).
- Model catalog updated to 17 models with May 2026 pricing (Claude Opus 4.8, GPT-5.5, Gemini 3.5 Flash).
- High-contrast theme overrides extended for new UI components.

## 3.1.6 — 2026-04-11

### Added

- **Dynamic pricing catalog** — remote fetch with ETag caching, 24h TTL, and bundled fallback. Prices stay current without extension updates.
- **Price comparison table** — sidebar dashboard shows per-turn cost across all 17 models, sorted ascending by total cost. Active model highlighted.
- **Refresh Pricing command** — `Tokalator: Refresh Pricing Catalog` fetches latest rates on demand.
- **Monthly pricing workflow** — GitHub Actions cron (`fetch-pricing-agent.py` via Agno + Gemini) refreshes `models.json` on the 1st of each month.

### Changed

- Dashboard top block compacted: single-row budget display with smaller padding and font.
- Removed turn-related emoji from Next Turn Preview section.
- Model selector label removed for cleaner layout.

## 3.1.5 — 2026-04-07

### Added

- **Price estimation in sidebar dashboard** — new cost box showing input cost, output cost (at max capacity), and total estimated turn cost per API call
- Per-MTok pricing for all 17 model profiles (Anthropic, OpenAI, Google)
- Model selector dropdown now displays input/output prices alongside context window size
- `/count` command shows estimated input cost, output cost, and total turn cost
- `/model` command and model list show per-MTok rates for each model

### Changed

- `ModelProfile` interface extended with `inputCostPerMTok` and `outputCostPerMTok`
- `ContextSnapshot` now includes `CostEstimate` with full cost breakdown
- npm dependency audit fixes (0 vulnerabilities)

## 3.1.3 — 2026-03-21

### Fixed

- Session logger receiving wrong object shape — all logged fields were undefined
- `logOptimize` called with wrong arguments (threshold passed as token count)
- Missing `await` on model switch caused stale token budget in response
- Dashboard listener memory leak — subscription now properly disposed

### Changed

- Model list updated to 17 profiles: Claude Opus/Sonnet 4.6, GPT-5.4, GPT-5.4 Mini, GPT-5.2/5.1 Codex, Gemini 3.x
- Model auto-detection improved: `vscode.lm.onDidChangeChatModels` listener added
- Unknown model warning when switching to a model not in profiles
- Security: Next.js 16.2.1 (5 CVEs patched), hono, flatted

## 3.1.2 — 2026-03-06

### Added

- Auto-sync model from Copilot chat window

### Fixed

- Stale token counts after rapid file switching
- Duplicate tab entries in multi-root workspaces
- `CLAUDE.md` and `AGENTS.md` now counted in instruction scanner budget
- Pin/unpin event propagation in dashboard

## 3.1.1 — 2026-02-11

### Fixed

- **CSP event delegation** — replaced all inline `onclick`/`ondblclick`/`onchange` handlers with `data-action` attributes and delegated listeners inside the nonce'd script block; CSP `script-src 'nonce-...'` was silently blocking every button click
- **Token formatting** — `fmtTokens` now shows `1.0M` for 1,000,000+ instead of `1000.0K`
- **Model switch sync** — dashboard handler now `await`s `setModel()` so the dropdown doesn't flicker
- **Dashboard tests** — 14 new tests covering message handling, HTML output (no onclick), CSP nonce, URI round-trip

## 3.1.0 — 2026-02-11

### Fixed

- **Pin/Unpin/Close buttons** — rewritten `renderTab` as pure string concatenation with `&apos;` HTML entities; nested template literals were mangling onclick quote escaping through esbuild
- **High Contrast Dark/Light** — all card backgrounds set to `transparent !important` via `data-vscode-theme-kind` attribute selectors; borders use `contrastBorder` on every interactive and card element
- **Dashboard CSS** — proper VS Code theme variable fallback chains (sidebar → general foreground → safe defaults); no more grey card tints in any theme
- **Budget breakdown bar widths** — rewritten from nested template literal to string concatenation IIFE so percentages compute correctly
- **Model sync from chat** — `@tokalator /model` now writes back to VS Code settings (`tokalator.model`) so dashboard selector, Settings UI, and chat all stay in sync immediately
- **Async model switch** — `setModel()` properly awaits workspace rescan and refresh before returning; config change listener has loop guard
- Marketplace README lists all 11 chat commands and High Contrast support

## 0.3.0 — 2026-02-10

### Fixed

- Dashboard text now readable in all VS Code themes (Dark, Abyss, High Contrast)
- Added full fallback chain for CSS variables: sidebar → general foreground → safe defaults
- Buttons, inputs, badges, and borders all inherit theme colors correctly when sidebar-specific vars are undefined

## 0.2.9 — 2026-02-10

### Changed

- Dashboard colors aligned to GitHub Primer palette — green (#3fb950), yellow (#d29922), red (#f85149), blue (#58a6ff)
- Subtler budget level tints, rounded buttons, muted section titles, tabular-nums stat badges
- Preview box uses blue accent; growth bars with smooth hover transition

### Fixed

- Marketplace README and tokalator.wiki extension page now list all 11 chat commands and 10 features (was 6 commands / 8 features)
- extension.json updated to 14 model profiles, current tokenizer model names, and v0.2.9 install references

## 0.2.8 — 2026-02-10

### Added

- **Next Turn Preview**: New `/preview` chat command estimates token cost before sending
- Dashboard now shows a "🔮 Next Turn Preview" box with estimated growth, remaining turns, and overflow warnings
- Status bar shows a loading spinner during initialization

### Fixed

- **Dashboard sync bug**: Dashboard now refreshes when sidebar becomes visible again after being hidden/collapsed
- **Stale webview reference**: Properly clears webview reference on dispose, preventing errors when posting to destroyed views
- **Initial activation**: Extension activation is now async; forces a fresh snapshot after all listeners are registered
- Dashboard triggers a fresh refresh on panel open to catch any changes made while it was hidden

## 0.2.7 — 2026-02-10

### Added

- GPT-5.2 Codex, GPT-5 Mini, GPT-4.1 model profiles
- Claude Haiku 4.5 (replacing outdated Haiku 3.5)

### Removed

- Deprecated models: GPT-4o, GPT-4o Mini, Claude Haiku 3.5

### Fixed

- Model profile test counts updated for 14 models (4 Anthropic, 7 OpenAI, 3 Google)

## 0.2.6 — 2026-02-08

### Changed

- New marketplace icon: minimal abacus with red/dark beads, metallic frame, specular reflections on dark charcoal background — matches site branding

## 0.2.5 — 2026-02-08

### Added

- `/unpin` command to unpin files and return them to normal relevance scoring
- `/reset` command to clear session state (turn counter and context rot tracking)
- `/compaction` command with per-turn token growth analysis and actionable recommendations
- Budget breakdown panel in sidebar dashboard (files, system, instructions, conversation, output)
- Context growth sparkline visualization in sidebar with per-turn history
- Turn snapshot tracking for compaction analysis

### Changed

- `TurnSnapshot` and `BudgetBreakdown` types moved to shared types module

## 0.2.4 — 2026-02-08

### Fixed

- Renamed chat participant handle from `@tokens` to `@tokalator` across entire codebase
- Fixed missing commands not appearing on VS Code Marketplace listing
- Updated README commands to match new handle

## 0.2.3 — 2026-02-08

### Added

- Real tokenizer integration — Claude BPE and OpenAI o200k_base encoders
- Accurate token counting instead of heuristic estimation

## 0.2.2 — 2026-02-08

### Added

- `@tokalator` chat participant handle
- `/instructions` command for inline prompt guidance
- `/model` command for model info and context limits

## 0.2.0 — 2026-02-08

### Added

- Model selector for switching between AI models
- Workspace file scanning for context-aware analysis
- Updated model catalog: GPT-5.1/5.2, Gemini 3 Pro/Flash

### Fixed

- Close/pin buttons now always visible (not hover-only)
- LM API wording, folder path, and icon fixes

## 0.1.0 — 2026-02-07

### Added

- Real-time context dashboard sidebar panel
- `@context` chat participant with `/status`, `/budget`, `/optimize`, `/pin` commands
- Tab relevance scoring (language, imports, path, recency, diagnostics)
- Token budget estimation using Language Model API with fallback heuristic
- Status bar indicator showing context health
- One-click distractor tab closing
- File pinning system
- Chat turn tracking with context rot warnings
- Configurable relevance threshold, window size, refresh interval
