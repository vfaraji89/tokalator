---
description: Split work by its nature across models, and limit agents per prompt, for this project
argument-hint: "[status | on | off | max <n> | set <nature> <haiku|sonnet|opus|fable|main>]"
disable-model-invocation: true
---

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tokalator-route.mjs" $ARGUMENTS` from the project root and show the output as is. When it prints a routing table, follow that table from now on. When it says routing is off, ignore any earlier table.
