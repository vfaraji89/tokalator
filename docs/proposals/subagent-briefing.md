# Proposal: brief each subagent with the slice of the code maps its task needs

Status: **prototype in this PR, benchmark designed but not run.** No token savings are claimed yet.
Mark each open question at the end **yes**, **no** or **change** in the review.

Scope: `claude-plugin/` only (MIT, standard library). No change to `tokalator-mcp/` or
`tokalator-extension-vs/`; the benchmark script reads the extension's `models.json` as a data file.

## The gap

Every subagent Claude Code starts, apart from a fork, begins with an empty context. In the words of the
[subagent docs](https://code.claude.com/docs/en/sub-agents#what-loads-at-startup): *"It doesn't see
your conversation history, the skills you've already invoked, or the files Claude has already read."*
It gets a system prompt, the delegation message Claude writes, CLAUDE.md and a git status snapshot,
and **the built-in Explore and Plan agents skip CLAUDE.md and git status** to stay cheap.

So the subagent used most for research starts with the least context and has to grep and read its way
back to files the main agent may already know. Tokalator already has a cheap answer on disk:
`GLOSSARY.md` and `SITE-MAP.md`, built without a model. Nothing puts them in front of subagents.

How big the waste is hasn't been measured for Tokalator. One public measurement exists, from the author
of a competing tool on their own machine ([dev.to, jgravelle](https://dev.to/jgravelle/your-claude-code-subagents-pay-for-n98)):
across 722 subagent logs, re-reads of files another agent had already read were 9–13% of file content
read, and the starting context, re-sent on every request, was 52–69% of subagent tokens in their three
busiest sessions. Treat those as their claims. The second number is also a warning for this proposal: a
briefing adds to that starting context, so it has to stay small (see [Cost](#cost-of-the-briefing-itself)).

## Feasibility: checked against the Claude Code docs on 2026-12-10

| Question | Answer from the [hooks reference](https://code.claude.com/docs/en/hooks) |
|---|---|
| Is there an event when a subagent starts? | Yes, `SubagentStart`: when Claude spawns a subagent with the Agent tool, when it resumes one, and each time an in-process agent-team teammate handles a new message. Matchers filter by agent type (`Explore`, `Plan`, `general-purpose`, custom names, `plugin:name`). |
| Can it add context to the subagent? | **Yes.** `hookSpecificOutput.additionalContext` is *"added to the subagent's context at the start of its conversation, before its first prompt."* It can't block the subagent. |
| Does it see the subagent's task? | **No.** Its input is the common fields plus `agent_id` and `agent_type`. There is no prompt field. |
| Who sees the task? | `PreToolUse` on the `Agent` tool: `tool_input` holds `prompt`, `description`, `subagent_type` and `model`. |
| Could PreToolUse rewrite the prompt instead? | Technically, with `updatedInput`. But in auto mode a changed call with no `permissionDecision` can be denied, and returning `"allow"` would skip permission prompts. Too much power for a context plugin, so the prototype doesn't do it. |
| Size limit? | Over 10,000 characters, Claude Code writes the text to a file and passes only a 2,000-character preview. The prototype stays under 9,500. |
| Repeats? | When the hook runs again for the same subagent, Claude Code injects the text only if the subagent doesn't already hold it, and again after auto-compaction drops it. |
| Wording? | The docs advise factual statements, not instructions, because text that reads like out-of-band commands can trip Claude's prompt-injection defenses. The briefing is written that way. |
| Exceptions | The built-in `web-fetch` subagent runs `SubagentStart` hooks from managed settings only, so it's never briefed. Plugin hooks also run inside subagents. |

**Verdict: feasible, with one gap.** `SubagentStart` can brief a subagent but can't see its task, and
`PreToolUse` can see the task but can't brief the subagent. The prototype joins the two (below). Search
results also show open feature requests asking for the prompt on `SubagentStart` (an `updatedPrompt`
field); I read only their titles. If Claude Code adds it, the PreToolUse half can go.

## Is it novel? Honestly, partly

Built into Claude Code:

- **CLAUDE.md:** reaches `general-purpose` and custom subagents, not Explore or Plan. It's the same
  static text for every task, and putting a 110k-character glossary there would cost every request.
- **`skills` in a custom agent's frontmatter:** preloads fixed content, custom agents only.
- **`--append-subagent-system-prompt`:** non-interactive mode only, the same text for every subagent.
- **Forks:** inherit the whole conversation, which is the expensive end of the trade.
- **The delegation message:** Claude can already name files in it. This proposal automates that, with
  source-checked line numbers, whatever Claude remembered to include.

Other tools:

- **jCodeMunch** (MCP server for symbol lookup): its author writes that `jcodemunch-mcp init --guidance`
  adds a condensed repo briefing to each spawned subagent. I haven't checked how it works or what it injects.
- **context-optimizer** ships its own Haiku `scout` subagent and read de-duplication.

So "brief subagents" is not new as an idea. What would be Tokalator's own:

1. **A per-task slice**, chosen from the delegation prompt, not one fixed briefing for every subagent.
2. **No model, no server, no index service:** two markdown files already on disk, about 45 ms per subagent.
3. **It reaches Explore and Plan**, which skip CLAUDE.md.
4. **A published A/B benchmark** with the method in the repo, tied to the arXiv paper.

Point 4 is what makes it worth showing. Without a measured number, this is one more context plugin.

## Design (as built)

```
Claude calls Agent(prompt, subagent_type)
  └─ PreToolUse hook (matcher Agent|Task)   → save the prompt's search terms as a pending entry; no output
Claude Code starts the subagent
  └─ SubagentStart hook                     → claim the oldest pending entry of that agent type,
                                              pick matching map rows, return them as additionalContext
```

**What's stored:** the search terms (words, identifiers, paths), never the prompt itself, in
`${CLAUDE_PLUGIN_DATA}/briefing/<hash of session id>/` (or the temp folder without a plugin), one file per
entry, owner-only permissions. Entries expire after 10 minutes. `briefings.jsonl` beside them logs each
briefing's agent id, size and files, which the benchmark uses.

**Matching a subagent to its task:** `SubagentStart` claims an entry with an atomic rename, so two
subagents never get the same one. It takes the oldest entry of the same agent type (a plugin-scoped type
like `my-plugin:reviewer` matches `reviewer`). If none matches and exactly one entry is pending, it takes
that one. If several are pending and none matches, it briefs nobody rather than guess. A resumed subagent
or a teammate's new message finds no entry and gets nothing extra.

**Choosing the slice** (lexical, deterministic):

- Words from the prompt are split (`claudeCodeUsage` → claude, code, usage), common words dropped, and
  lightly stemmed (`installer` → `install`).
- Each file in the maps scores by where words appear: its path (×3), its declaration names (×2), its
  documented purpose (×1). Each word is weighted by how rare it is across files (IDF with a floor), so
  `extension` in 80 paths counts for little and `recordcost` for a lot.
- A file path or exact declaration name in the prompt scores +10 or +6.
- Files below 30% of the top score are dropped; at most 8 files, 12 declarations each (matching ones
  first), and 5 local imports.
- Default cap 6,000 characters, `TOKALATOR_BRIEFING_CHARS` to change it, hard limit 9,500.

**Switches:** `TOKALATOR_BRIEFING=off` turns it off (the benchmark's control arm). The hook always exits 0,
so a failure never blocks or changes a subagent.

**Measured on this repository** (maps of about 111k + 46k characters, three example tasks):

| Task given to the subagent | Files in slice | Briefing size |
|---|---|---|
| Find where recordCost prices cache writes in claudeCodeUsage and check the long context multiplier | 8 | 4,078 chars |
| Review the SessionStart hook in the glossary plugin and how the installer merges hooks into settings.json | 6 | 2,515 chars |
| How does the VS Code extension decide tab relevance? | 5 | 2,081 chars |

At a rough 4 characters per token that's about 500–1,000 tokens; I didn't run the tokenizer.
`SubagentStart` took about 45 ms in this container. Try any task with
`claude-plugin/bin/tokalator-brief --root . --preview "<task>"`.

### Cost of the briefing itself

The briefing sits at the start of the subagent's context, so it's re-sent with every request the subagent
makes: cache-written once, then cache-read at a fraction of the input price (10% for Haiku 5.5 and 2.5% for
Fable 5.1 in `models.json`). It pays off only if
it saves more than it costs: fewer Grep/Glob/Read calls, and fewer and shorter tool results. That's exactly
what the benchmark has to show. A slice that doesn't help is pure cost, which is why nothing is injected
when nothing matches.

### Known limits

- **Parallel subagents of the same type** each get *a* matching slice in launch order, but if Claude Code
  starts them in a different order than it calls the hooks, two could swap. Not verified either way.
- **Hook order:** the design assumes `PreToolUse` for an Agent call finishes before that subagent's
  `SubagentStart`. That's the natural order, but the docs don't state it. Needs a real session to confirm.
- **Lexical matching:** a task described in words that aren't in the code ("why is the bill wrong") gets
  little or nothing.
- **Stale maps:** the maps refresh at SessionStart, on review prompts and at Stop. A subagent started after
  the main agent edited files in the same turn sees the map from before the edit. The briefing says the
  source is the authority.
- **Coverage:** only what the maps index (Python, JS/TS, `package.json`). This PR adds the plugin's own
  extensionless scripts to the generator so they're indexed too.

## Benchmark design

**Question:** with the same maps on disk, does briefing subagents reduce their tokens and tool calls
without making answers worse?

**Arms:**

| Arm | Setup |
|---|---|
| A, control | Plugin on, `TOKALATOR_BRIEFING=off` (maps exist, no briefing) |
| B, briefing | Plugin on, briefing on |
| C, optional | No plugin, to separate the maps' own effect |

A against B isolates the briefing. C answers the wider "do code maps cut tokens" question from
[growth-critique.md](growth-critique.md).

**Repositories:** this one plus three public repos of different sizes and languages, each pinned to a
commit. **Tasks:** about 10 per repo, of the kind Claude hands to Explore: find where X is computed, list
callers of Y, which tests cover Z. Each has a known answer (file and line) so correctness can be scored.
The prompt asks for the Explore subagent so delegation happens every run.

**Runs:** 5 per task per arm, a fresh checkout each time, the same model, run with
`claude -p "<task>" --plugin-dir claude-plugin --output-format json`. Agent runs vary, so no single run is
reported.

**Measured from transcripts** (each subagent's own `.jsonl` in the session's `subagents/` folder, read by
`claude-plugin/bench/subagent_tokens.py`):

- prompt tokens (input + cache read + cache write), per run and for the first request (the briefing's own cost)
- output tokens, request count, tool calls, and Read/Grep/Glob calls
- API-equivalent cost, priced per request with Tokalator's `models.json` (same rules as `recordCost()`)
- correctness: does the answer name the expected file
- the main session's tokens too, so a saving inside the subagent isn't lost elsewhere

```sh
python3 claude-plugin/bench/subagent_tokens.py runs/A runs/B \
  --catalog tokalator-extension-vs/models.json
```

**Report:** per task, the median and range for each arm and the paired difference; overall, the median
paired change and how many tasks got worse. Publish the tasks, the raw transcripts' totals and the script.

**Start small:** a pilot of one repo, 5 tasks, 3 runs per arm is 30 runs. That shows whether the effect is
big enough to be worth the full 400 runs (4 repos × 10 tasks × 5 runs × 2 arms). Running it uses your
Claude Code account, so when and how much is your call.

**Unverified for the script:** the transcript format is internal to Claude Code. The script follows the same
fields `tokalator-mcp` already parses (`message.usage`, one line per content block, de-duplicated by message
id) and is tested on fixtures, not on real subagent transcripts yet.

## Results

None yet. Nothing in this PR has been measured on real Claude Code sessions.

## What's in this PR

| File | What |
|---|---|
| `claude-plugin/bin/tokalator-brief` | The two-hook briefing and a `--preview` mode |
| `claude-plugin/hooks/hooks.json` | `PreToolUse` (matcher `Agent\|Task`) and `SubagentStart` entries |
| `claude-plugin/bin/tokalator-generate` | Indexes the plugin's extensionless scripts too |
| `claude-plugin/bench/subagent_tokens.py` | Transcript analyzer for the benchmark |
| `claude-plugin/tests/test_briefing.py`, `test_bench.py` | 16 new tests; all 25 plugin tests pass |

The standalone installer (`bin/tokalator-install`) doesn't install the briefing hooks yet.

## Questions for the reviewer

1. Run the pilot (30 runs)? Which repos and tasks should it use?
2. For the first release, briefing on by default, or opt-in with `TOKALATOR_BRIEFING=on`?
3. Is 6,000 characters the right default cap?
4. Should the benchmark script live in the MIT plugin, as here, or in `tokalator-mcp`?
5. Does this replace the auto-save memory proposal (draft PR 55) as the 4.3 feature, or join it?
6. Does the arXiv paper's method already define how this should be measured?
