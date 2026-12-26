# Tokalator GitHub Action

After a Claude Code run in CI, adds a compact usage and harness report to the job summary, and optionally keeps one PR comment up to date. Reads the runner's local Claude Code logs; nothing is sent anywhere except the optional comment.

```yaml
- uses: anthropics/claude-code-action@v1
  with:
    anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}

- uses: vfaraji89/tokalator/action@main
  if: always()
  with:
    comment: true
```

| Input | Default | |
| --- | --- | --- |
| `claude-dir` | `$HOME/.claude` | Config directory holding `projects/` |
| `project` | workspace | Directory the sessions ran in |
| `days` | `1` | Days of sessions to include |
| `comment` | `false` | Post or update one PR comment (needs `pull-requests: write`) |
| `monthly-summary` | `false` | Also add the month report: spend, cost per commit and PR, cache, waste, plan fit, next changes |
| `month-offset` | `1` | Month for that report: `0` the current one, `1` the previous one |
| `github-token` | `github.token` | Token for the comment |

For a monthly summary, run the action on a schedule (for example `cron: '0 6 1 * *'`) with `monthly-summary: true`. It renders the same report as `tokalator report --month`.

The report: API-equivalent cost, requests, tokens, cache hit rate, tokens loaded before you type, cost per model with a bar, the five heaviest harness components, and up to five suggestions. Prices are API list prices.

`dist/` is the bundled Tokalator CLI (`pnpm --filter tokalator-mcp bundle:action`). AGPL-3.0-or-later.
