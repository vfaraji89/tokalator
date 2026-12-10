#!/usr/bin/env python3
"""Compare subagent token use between benchmark arms, from Claude Code transcripts.

Each argument is one arm: a directory (or a single .jsonl file) holding the session folders of that
arm's runs. Every `*.jsonl` file under a `subagents/` folder is one subagent run. For each run this
sums the usage Claude Code logged per API request and counts tool calls, then prints the median and
range per arm. With --catalog it prices each request with Tokalator's models.json.

    python3 subagent_tokens.py runs/without runs/with --catalog ../../tokalator-extension-vs/models.json

The transcript format is internal to Claude Code and can change; unknown lines are skipped.
Standard library only.
"""
from __future__ import annotations

import argparse
import json
import re
import statistics
import sys
from pathlib import Path

SEARCH_TOOLS = {'Read', 'Grep', 'Glob', 'LS'}


def model_key(model_id):
    """claude-haiku-4-5-20251001, claude-haiku-4.5 and claude-haiku-4-5 share one key."""
    key = re.sub(r'\[[^\]]*\]$', '', model_id.lower())
    key = re.sub(r'-\d{8}$', '', key)
    return re.sub(r'[^a-z0-9]', '', key)


def load_catalog(path):
    data = json.loads(Path(path).read_text(encoding='utf-8'))
    return {model_key(m['id']): m for m in data.get('models', [])}


def request_cost(usage, rates):
    """API-equivalent dollars for one request; same rules as recordCost() in tokalator-mcp."""
    prompt = usage['input'] + usage['cache_read'] + usage['cache_write_5m'] + usage['cache_write_1h']
    long_context = rates.get('longContext')
    if long_context and prompt <= long_context.get('threshold', float('inf')):
        long_context = None
    speed = 2 if usage.get('fast') else 1
    in_mul = (long_context or {}).get('inputMultiplier', 1) * speed
    out_mul = (long_context or {}).get('outputMultiplier', 1) * speed
    price_in = rates['inputCostPerMTok']
    return (usage['input'] * price_in * in_mul
            + usage['cache_read'] * rates.get('cachedInputCostPerMTok', price_in) * in_mul
            + usage['cache_write_5m'] * rates.get('cacheWriteCostPerMTok', price_in * 1.25) * in_mul
            + usage['cache_write_1h'] * price_in * 2 * in_mul
            + usage['output'] * rates['outputCostPerMTok'] * out_mul) / 1_000_000


def read_run(path):
    """One subagent transcript -> totals. Claude Code writes one line per content block, so
    usage is counted once per message id and tool calls once per tool_use id."""
    requests, tools = {}, {}
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if not isinstance(entry, dict) or entry.get('type') != 'assistant':
            continue
        message = entry.get('message')
        if not isinstance(message, dict):
            continue
        for block in message.get('content') or []:
            if isinstance(block, dict) and block.get('type') == 'tool_use':
                tools[block.get('id') or len(tools)] = block.get('name', '?')
        usage, model = message.get('usage'), message.get('model')
        if not isinstance(usage, dict) or not isinstance(model, str) or model == '<synthetic>':
            continue
        split = usage.get('cache_creation') or {}
        requests[message.get('id') or entry.get('requestId') or entry.get('uuid') or len(requests)] = {
            'model': model,
            'input': int(usage.get('input_tokens') or 0),
            'output': int(usage.get('output_tokens') or 0),
            'cache_read': int(usage.get('cache_read_input_tokens') or 0),
            'cache_write_5m': int(split.get('ephemeral_5m_input_tokens') or 0) if split
            else int(usage.get('cache_creation_input_tokens') or 0),
            'cache_write_1h': int(split.get('ephemeral_1h_input_tokens') or 0) if split else 0,
            'fast': usage.get('speed') == 'fast',
        }
    return requests, tools


def summarize_run(path, catalog):
    requests, tools = read_run(path)
    run = {'file': str(path), 'requests': len(requests), 'tool_calls': len(tools),
           'search_calls': sum(1 for name in tools.values() if name in SEARCH_TOOLS),
           'prompt_tokens': 0, 'output_tokens': 0, 'first_prompt_tokens': 0, 'cost': 0.0, 'unpriced': 0}
    for index, usage in enumerate(requests.values()):
        prompt = usage['input'] + usage['cache_read'] + usage['cache_write_5m'] + usage['cache_write_1h']
        run['prompt_tokens'] += prompt
        run['output_tokens'] += usage['output']
        if index == 0:
            run['first_prompt_tokens'] = prompt
        rates = catalog.get(model_key(usage['model'])) if catalog else None
        if rates:
            run['cost'] += request_cost(usage, rates)
        else:
            run['unpriced'] += 1
    return run


def find_runs(target):
    target = Path(target)
    if target.is_file():
        return [target]
    return sorted(p for p in target.rglob('*.jsonl') if 'subagents' in p.parts)


def spread(values):
    if not values:
        return {'median': None, 'min': None, 'max': None}
    return {'median': statistics.median(values), 'min': min(values), 'max': max(values)}


def summarize_arm(target, catalog):
    runs = [summarize_run(path, catalog) for path in find_runs(target)]
    metrics = ['prompt_tokens', 'first_prompt_tokens', 'output_tokens', 'requests', 'tool_calls', 'search_calls']
    if catalog:
        metrics.append('cost')
    return {'arm': str(target), 'runs': len(runs), 'unpriced_requests': sum(r['unpriced'] for r in runs),
            **{metric: spread([r[metric] for r in runs]) for metric in metrics}}


def format_value(metric, value):
    if value is None:
        return '-'
    return f'${value:.4f}' if metric == 'cost' else f'{value:,.0f}' if value >= 100 else f'{value:g}'


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('arms', nargs='+', help='One directory (or transcript) per arm')
    parser.add_argument('--catalog', help="Tokalator's models.json, to price requests")
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    catalog = load_catalog(args.catalog) if args.catalog else None
    arms = [summarize_arm(arm, catalog) for arm in args.arms]
    if args.json:
        print(json.dumps(arms, indent=2))
        return 0
    metrics = [m for m in arms[0] if isinstance(arms[0][m], dict)]
    print('| metric (median, min–max per subagent run) | ' + ' | '.join(a['arm'] for a in arms) + ' |')
    print('|---|' + '---|' * len(arms))
    print('| subagent runs | ' + ' | '.join(str(a['runs']) for a in arms) + ' |')
    for metric in metrics:
        cells = []
        for arm in arms:
            s = arm[metric]
            cells.append(f'{format_value(metric, s["median"])} ({format_value(metric, s["min"])}–{format_value(metric, s["max"])})')
        print(f'| {metric} | ' + ' | '.join(cells) + ' |')
    if catalog and any(a['unpriced_requests'] for a in arms):
        print('\nSome requests used models missing from the catalog and are not priced.', file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
