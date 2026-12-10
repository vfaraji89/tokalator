import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'bench/subagent_tokens.py'


def assistant(message_id, blocks, usage, model='claude-haiku-4-5-20251001'):
    return json.dumps({'type': 'assistant', 'message': {'id': message_id, 'model': model,
                                                        'content': blocks, 'usage': usage}})


class BenchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='bench tests ')
        self.root = Path(self.temp.name)
        self.catalog = self.root / 'models.json'
        self.catalog.write_text(json.dumps({'models': [{'id': 'claude-haiku-4.5', 'inputCostPerMTok': 1,
                                                        'outputCostPerMTok': 5, 'cachedInputCostPerMTok': 0.1,
                                                        'cacheWriteCostPerMTok': 1.25}]}))

    def tearDown(self):
        self.temp.cleanup()

    def write_run(self, arm, name, lines):
        folder = self.root / arm / 'session' / 'subagents'
        folder.mkdir(parents=True, exist_ok=True)
        (folder / name).write_text('\n'.join(lines) + '\n')

    def run_script(self, *args):
        result = subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def test_dedupes_blocks_and_prices(self):
        usage = {'input_tokens': 1000, 'output_tokens': 100, 'cache_read_input_tokens': 10000,
                 'cache_creation_input_tokens': 2000}
        self.write_run('a', 'agent-1.jsonl', [
            assistant('m1', [{'type': 'text', 'text': 'looking'}], usage),
            assistant('m1', [{'type': 'tool_use', 'id': 't1', 'name': 'Grep'}], usage),  # same request
            assistant('m2', [{'type': 'tool_use', 'id': 't2', 'name': 'Read'},
                             {'type': 'tool_use', 'id': 't3', 'name': 'Bash'}], usage),
            '{"type": "user", "message": {"content": "tool result"}}',
            'not json',
        ])
        self.write_run('a', 'ignored.txt', ['x'])
        (self.root / 'a' / 'session' / 'main.jsonl').write_text(assistant('m9', [], usage))  # not a subagent
        [arm] = json.loads(self.run_script(str(self.root / 'a'), '--catalog', str(self.catalog), '--json'))
        self.assertEqual(arm['runs'], 1)
        self.assertEqual(arm['requests']['median'], 2)
        self.assertEqual(arm['prompt_tokens']['median'], 26000)
        self.assertEqual(arm['first_prompt_tokens']['median'], 13000)
        self.assertEqual(arm['tool_calls']['median'], 3)
        self.assertEqual(arm['search_calls']['median'], 2)
        per_request = (1000 * 1 + 10000 * 0.1 + 2000 * 1.25 + 100 * 5) / 1_000_000
        self.assertAlmostEqual(arm['cost']['median'], 2 * per_request)

    def test_two_arms_table(self):
        small = {'input_tokens': 10, 'output_tokens': 1}
        for i, total in enumerate([100, 300, 200]):
            self.write_run('without', f'agent-{i}.jsonl', [assistant(f'w{i}', [], dict(small, input_tokens=total))])
            self.write_run('with', f'agent-{i}.jsonl', [assistant(f'v{i}', [], dict(small, input_tokens=total // 2))])
        table = self.run_script(str(self.root / 'without'), str(self.root / 'with'))
        self.assertIn('| subagent runs | 3 | 3 |', table)
        self.assertIn('| prompt_tokens | 200 (100–300) | 100 (50–150) |', table)


if __name__ == '__main__':
    unittest.main()
