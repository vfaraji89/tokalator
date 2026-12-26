# Proposal: working memory that survives compaction and new sessions (4.3)

Status: **for review, nothing built yet.** Written 2026-12-10 for a 4.3 release on 2026-12-15. Each item
ends with a recommendation; mark it **build**, **later** or **drop** in the review.

Scope: `claude-plugin/` only. **No change to `tokalator-extension-vs/` or `tokalator-mcp/`.** The plugin
stays MIT, dependency-free Python, and runs without the AGPL packages installed.

## The gap

When Claude Code compacts, or when you start a new session after `/clear` or the next morning, the
*working state* of the last session is gone or blurred:

- Compaction replaces the conversation with a summary written by the model. Exact details (which test
  failed, the command that reproduces it, the file you were halfway through) come back as paraphrase,
  if at all. Claude Code reloads up to five recently modified files, CLAUDE.md and auto memory, and
  summarizes everything else, including context that hooks added earlier.
- A new session starts from nothing but CLAUDE.md and auto memory.
- The plugin's hooks today only refresh `GLOSSARY.md` and `SITE-MAP.md`. Nothing reads `transcript_path`.

### What Claude Code already does, and where this fits

Two built-in features overlap with "auto-save memory", so the pitch has to be precise:

| | Compaction summary | Auto memory (on by default) | **This proposal** |
|---|---|---|---|
| Written by | The session model, at compaction | Claude, when it decides to | Plugin hooks, at fixed points |
| Holds | The conversation so far | Preferences, corrections, decisions, references | **Working state:** files edited, commands, failing tests, open todos, last request, next step |
| Exact facts | Paraphrased | Skips file paths and debugging fixes by design | Copied from the transcript |
| Survives `/clear` or a new session | No | Yes | Yes |
| Shows its cost | No | No | Yes |

Auto memory deliberately skips "anything it can derive from the codebase, such as architecture, file
paths, or debugging fixes". That is exactly the "where was I" state. So this is a **session handoff
note**, not a second long-term memory. It must not write into `~/.claude/projects/<project>/memory/`,
which Claude owns.

## The test for "real added value"

An item is worth building only if it gives you at least one of these:

1. **Survives the boundary:** the working state is still there after compaction, `/clear` or a new session.
2. **Exact, not paraphrased:** paths, commands and test names copied from the transcript.
3. **Shows its price:** tokens it adds back to context, and dollars if a model was called.
4. **Fits the plugin:** no new dependency, MIT on its own, safe to run on every session.

---

## What changed from the plan in chat

The plan in chat was: save on PreCompact, call Haiku through `claude -p` for the summary, fall back to
facts only, reload on SessionStart. Reading the current hooks reference changed two things:

- **Claude Code hands its own LLM summary to a `PostCompact` hook** in the `compact_summary` field. That
  summary is already paid for, so on the compaction path the LLM part costs nothing extra.
- **A `PreCompact` hook's stdout becomes instructions for that summary.** So the exact facts can be fed
  *into* Claude Code's own compaction, instead of competing with it.

So the LLM summary stays, but the paid Haiku call is only needed for sessions that end **without** ever
compacting (item 5).

## 1. Facts checkpoint on every turn (`Stop`, no model call)

A new `bin/tokalator-memory` script, run from the existing `Stop` hook entry, reads the transcript tail
from `transcript_path` and rewrites the **Facts** section of the memory file:

```markdown
<!-- tokalator memory · session 00893aaf · branch feat/auth · 2026-12-12 14:03 · ~640 tokens -->
## Facts (from the transcript)
- Last request: "make the OAuth refresh test pass"
- Edited: src/auth/refresh.ts, test/auth/refresh.test.ts
- Commands: `npm test -- refresh` (failed, exit 1)
- Failing: refresh.test.ts › renews token before expiry
- Open todos: wire refresh into middleware; update CHANGELOG
```

- **Input:** `assistant` entries with `tool_use` (Edit, Write, Bash and the task tools), `tool_result`
  entries with `is_error`, and the last user prompt. Unknown entry types are skipped, not fatal.
- **Fast:** it keeps a byte offset per session in the plugin's data folder and parses only new lines,
  so a long transcript doesn't slow every turn.
- **Redaction:** commands are passed through a small filter for obvious secrets (`*_TOKEN=`,
  `Authorization:`, `sk-…`, `ghp_…`) before they are written.

**Value:** criteria 1, 2 and 4. The file is always current, so a crash or a closed terminal loses at
most one turn. This is also why the save doesn't depend on `SessionEnd`, whose hooks share a
1.5-second budget that a plugin's own `timeout` can't raise.
**Cost:** medium, about 200 lines plus fixtures. This is the shared transcript reader that the
budget-guard hook in [`agent-loop-visibility.md`](agent-loop-visibility.md) (item 3) also needs, so 4.4
reuses it.
**Risk:** the transcript's entry format is internal to Claude Code and "changes between versions"
(sessions docs). Fixture tests pin the shapes we read, and a parse failure writes nothing rather than
something wrong.
**Recommendation:** build.

## 2. Steer Claude Code's own compaction (`PreCompact`)

On `PreCompact` (both `manual` and `auto`), print the Facts section to stdout with one line above it:
*"Keep these facts verbatim in the summary."* Claude Code uses a PreCompact hook's stdout as
instructions for the compaction summary.

- Stdout must hold **only** that text: anything else printed there also becomes instructions.
- Capped well under the documented 10,000 characters per hook.
- Never blocks compaction (exit 0, no `decision`).

**Value:** criterion 2 inside the session, for no extra model call. The summary Claude Code was going
to write anyway now keeps the exact paths, commands and test names.
**Cost:** small, about 30 lines on top of item 1.
**Risk:** it adds a few hundred tokens to the compaction prompt, and with a manual `/compact <text>`
the user's own instructions also apply. The hook doesn't read or repeat `custom_instructions`.
**Recommendation:** build.

## 3. Save the compaction summary (`PostCompact`)

On `PostCompact`, write `compact_summary` into the **Summary** section of the same file, under the
Facts, with the time and trigger.

**Value:** criteria 1 and 3. This is the LLM summary you asked for, at **zero extra tokens**: Claude
Code already paid for it. It becomes readable, editable, and available to the next session.
**Cost:** small.
**Risk:** the summary can be long. It is trimmed to a token cap (`TOKALATOR_MEMORY_MAX_TOKENS`,
default 1,500) with the Facts kept whole.
**Recommendation:** build.

## 4. Load it back (`SessionStart`)

The SessionStart hook adds the memory file as `additionalContext`, depending on `source`:

| `source` | Action | Why |
|---|---|---|
| `startup`, `clear` | Load, if the file is for the same branch and under 3 days old | This is the gap |
| `compact` | Skip | The summary from item 2 already carries the facts; loading it again would pay twice |
| `resume`, `fork` | Skip | The conversation is still there |

- The loaded text opens with a header that states facts, not orders: *"Notes from the previous session
  on feat/auth, 2026-12-12 14:03, ~640 tokens. Check files before relying on them."* The hooks docs
  advise factual phrasing, because text framed as system commands can trip prompt-injection defences.
- Kept under 10,000 characters, past which Claude Code moves the text to a file and passes only a preview.
- `TOKALATOR_MEMORY=off` disables loading and saving.

**Value:** criteria 1 and 3: the handoff lands in the next session, with its price printed in one line.
**Cost:** small. It's a second hook entry next to the existing `tokalator-generate --hook`, which keeps
its own job.
**Risk:** stale notes. The branch and age checks, the timestamp, and "check files" in the header limit
that. Reloading is skipped wherever the conversation itself is still present.
**Recommendation:** build.

## 5. Haiku summary for sessions that never compacted (`claude -p`)

When a session ends without a compaction summary, a `SessionEnd` hook starts a **fully detached**
child process (the hooks docs' pattern for work that must outlive the hook) that writes the Summary:

```sh
TOKALATOR_MEMORY_CHILD=1 CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 \
claude -p --model haiku --output-format json --max-turns 1 --tools "" \
  --strict-mcp-config --no-session-persistence --max-budget-usd 0.05 \
  --system-prompt "Write a handoff note: goal, decisions and why, next step. Under 300 words." \
  < digest.txt
```

- **Input:** a digest, not the transcript: the Facts plus user prompts and the assistant's final texts,
  capped at about 30k tokens. That keeps it under Haiku 5.5's 100k long-context threshold.
- **Sign-in:** without `--bare`, `claude -p` uses the existing Claude Code login, so no API key.
  (`--bare` would need `ANTHROPIC_API_KEY`, so it's not used.)
- **No recursion:** the child loads plugins like any `claude -p`, so every Tokalator hook exits at once
  when `TOKALATOR_MEMORY_CHILD=1`. That includes `tokalator-generate`, which would otherwise regenerate
  the code maps from the child's working folder. The child runs in a temp folder.
- **Small and cheap:** `--system-prompt` replaces the default prompt, `--tools ""` removes tools,
  `--strict-mcp-config` loads no MCP servers. At Haiku 5.5's $0.10 / $0.50 per million tokens, a 30k
  digest with an 800-token note is about **$0.004**.
- **Fallback:** any error, timeout or missing `claude` leaves the Facts-only file in place.

**Value:** criteria 1 and 3 for short sessions, which never get a compaction summary.
**Cost:** medium. **Risk:** higher than 1 to 4. It spawns a process at every session end, including
scripted `claude -p` runs and CI. It sends a transcript digest in a second request. And the plugin
README promises "no model calls", which the growth critique lists as one of Tokalator's distinctive
points. Under the HIPAA configuration, or `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, credentials are removed
from hook environments, so the call fails and falls back.
**Recommendation:** build as **opt-in** (`TOKALATOR_MEMORY_SUMMARY=haiku`), default off, and keep "no
model calls unless you turn this on" in the README. It's the first item to cut if the week runs short:
1 to 4 already give an LLM summary for every session that compacts.

## 6. Show the price, and log it

Every save appends one line to `.claude/tokalator/memory-log.jsonl`:

```json
{"session":"00893aaf","event":"PostCompact","memory_tokens":642,"summary":"compact","summary_cost_usd":0}
{"session":"5c1e72d0","event":"SessionEnd","memory_tokens":701,"summary":"haiku","summary_cost_usd":0.0039,"model":"claude-haiku-5-5"}
```

- **Tokens added back:** estimated in the plugin (characters / 4). If the `tokalator` CLI is on `PATH`,
  the hook calls `tokalator count --text` for the exact count.
- **Dollars:** `total_cost_usd` and the per-model breakdown from the child's JSON output, so the model
  actually used is recorded. The `haiku` alias resolves to Haiku 4.5 on Bedrock and some clouds, at
  ten times the price.
- **Shown once per load:** the SessionStart header carries the token count, and a `systemMessage` line
  tells the user what the reload costs.

**Licensing:** the plugin does **not** import or copy `models.json` or any `tokalator-mcp` code. Prices
come from Claude Code's own output, and exact counts from running the separate `tokalator` program if
it's installed. That process boundary keeps the MIT plugin and the AGPL packages apart.
**Value:** criterion 3, the part neither built-in feature has.
**Cost:** small. **Recommendation:** build. Repricing with the catalog (`tokalator usage` reading the
log) is **later**, for 4.4.

---

## Where the file lives

`<project>/.claude/tokalator/memory.md`, next to `memory-log.jsonl`, with a `.gitignore` containing `*`
that the hook writes into that folder the first time.

- **Visible and editable**, which is the point: you can fix or delete a wrong line before the next session.
- **Never committed by accident**, without touching the repository's own `.gitignore`.
- Not `${CLAUDE_PLUGIN_DATA}` (hidden in `~/.claude/plugins/data/`) and not the auto memory folder
  (Claude's own). The byte offsets from item 1 do go in `${CLAUDE_PLUGIN_DATA}`, since nobody edits them.

## Privacy

- Facts and summaries can contain anything that passed through the session, including secrets printed
  by a command. Redaction (item 1) catches the obvious patterns only, and the README says so.
- Items 1 to 4 send nothing anywhere new. Item 5 sends a digest to the same provider and account as the
  session, in a separate request, which is why it's opt-in.
- Text from tool output (a web page, a file) can end up in the next session's context. The header frames
  it as notes to check, and the Facts are structured fields, not free text.

## Tests

`python3 -m unittest`, no new dependency, in the existing `claude-plugin` CI job:

- Transcript fixtures for each entry shape read: edits, Bash with exit codes, failing results, task
  tools, a truncated last line, an unknown entry type.
- One test per hook event: input JSON on stdin, then the expected file contents and stdout. PreCompact
  stdout must hold only the instruction text.
- The child command for item 5 is built with the right flags, and every hook exits early when
  `TOKALATOR_MEMORY_CHILD=1`. The subprocess is mocked.
- Redaction cases, the token cap and the 10,000-character cap.
- A manual check on a real Claude Code before release: `/compact`, `/clear`, a new session, `--resume`.

## Five days

| Day | Work |
|---|---|
| Thu 11 | Transcript reader, Facts, fixtures (item 1) |
| Fri 12 | PreCompact, PostCompact, SessionStart (items 2 to 4), `hooks.json` |
| Sat 13 | Log and price line (item 6), redaction, README, version 4.3.0 |
| Sun 14 | Item 5 behind its flag, if approved; manual check on real Claude Code |
| Mon 15 | Buffer, release |

Cut line: if Saturday slips, item 5 moves to 4.4. Items 1 to 4 and 6 stand on their own. Trace and
statusline from the agent-loop proposal move to 4.4, where the budget guard reuses item 1's reader.

## Checked against the docs, and what isn't confirmed

Read on 2026-12-10 from code.claude.com: [hooks](https://code.claude.com/docs/en/hooks),
[CLI reference](https://code.claude.com/docs/en/cli-reference),
[headless](https://code.claude.com/docs/en/headless), [memory](https://code.claude.com/docs/en/memory),
[sessions](https://code.claude.com/docs/en/sessions),
[context window](https://code.claude.com/docs/en/context-window),
[model config](https://code.claude.com/docs/en/model-config),
[plugins reference](https://code.claude.com/docs/en/plugins-reference),
[env vars](https://code.claude.com/docs/en/env-vars). Claude Code 2.1.341 was the installed version.

Confirmed in the docs: every hook gets `session_id`, `transcript_path`, `cwd` and `hook_event_name`.
PreCompact gets `trigger` (`manual` or `auto`) and `custom_instructions`, and its stdout steers the
summary. PostCompact gets `compact_summary`. SessionStart `source` is `startup`, `resume`, `clear`,
`compact` or `fork`, and `additionalContext` (or plain stdout) adds context. Command hooks default to a
600-second timeout and SessionEnd hooks to a shared 1.5 seconds. Every `claude -p` flag in item 5 exists.

Not confirmed, to check on Thursday:

1. **Transcript entry shapes** in 2.1.341, since the docs call the format internal.
2. **The login in a hook's child:** that `claude -p` started from a hook uses the subscription sign-in.
   The docs imply it (only `--bare` drops it); not tested.
3. **The task tool names** for open todos. Claude Code has more than one task-tracking tool.
4. **A detached child after `SessionEnd`** on macOS, Linux and Windows.
5. Whether `--setting-sources` could keep plugins out of the child. The env guard is used instead, since
   it doesn't depend on that.

## Questions for the reviewer

1. Item 5: opt-in with default off, as recommended, or on by default?
2. Load on every `startup`, or only after `/clear` and when the file is under a day old?
3. Workspace `.claude/tokalator/` (visible, editable) or `${CLAUDE_PLUGIN_DATA}` (out of the repository)?
4. The plugin is named `tokalator-glossary`. Keep the name for 4.3, so existing installs keep working,
   and rename later?
