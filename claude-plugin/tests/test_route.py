import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).parents[1] / 'scripts/tokalator-route.mjs'


class Route(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = {**os.environ, 'CLAUDE_PROJECT_DIR': tmp.name, 'TMPDIR': tmp.name}

    def cli(self, *args):
        return subprocess.run(['node', str(SCRIPT), *args], capture_output=True, text=True, env=self.env)

    def hook(self, event, **fields):
        r = subprocess.run(['node', str(SCRIPT), '--hook'], input=json.dumps({'hook_event_name': event, **fields}),
                           capture_output=True, text=True, env=self.env)
        self.assertEqual((r.returncode, r.stderr), (0, ''))
        return json.loads(r.stdout)['hookSpecificOutput'] if r.stdout else None

    def agent(self, description, prompt_id='p1', **fields):
        out = self.hook('PreToolUse', tool_name='Agent', prompt_id=prompt_id, tool_input={'description': description, **fields})
        if out:
            self.assertEqual(out['permissionDecision'], 'deny')
        return out and out['permissionDecisionReason']

    def test_off_until_enabled_and_off_again(self):
        self.assertIsNone(self.hook('SessionStart', source='startup'))
        self.assertIsNone(self.agent('anything'))
        self.cli('on')
        self.assertIn('[search]', self.hook('SessionStart', source='startup')['additionalContext'])
        self.assertIsNotNone(self.agent('anything'))
        self.cli('off')
        self.assertIsNone(self.agent('anything'))

    def test_nature_and_model(self):
        self.cli('on')
        self.assertIn('[search]', self.agent('find callers'))
        self.assertIn('[search]', self.agent('[constructor] x', model='haiku'))
        self.assertIn('model "haiku"', self.agent('[search] find callers', model='opus'))
        self.assertIn('model "haiku"', self.agent('[search] find callers'))
        self.assertIn('fork', self.agent('[search] x', model='haiku', subagent_type='fork'))
        self.assertIn('stays in this conversation', self.agent('[build] fix it', model='opus'))
        self.assertIsNone(self.agent('[search] find callers', model='haiku', subagent_type='Explore'))
        self.assertIsNone(self.agent('read a page', subagent_type='web-fetch'))

    def test_limit_holds_for_parallel_calls_and_resets_per_prompt(self):
        self.cli('on')
        self.cli('max', '2')
        self.agent('[search] refused calls use no slot', model='opus')
        with ThreadPoolExecutor(8) as pool:
            results = list(pool.map(lambda i: self.agent(f'[search] {i}', model='haiku'), range(8)))
        self.assertEqual(results.count(None), 2)
        self.assertIsNone(self.agent('[search] next', prompt_id='p2', model='haiku'))

    def test_commands(self):
        self.assertIn('off', self.cli().stdout)
        self.cli('on')
        self.assertIn('model "sonnet"', self.cli('set', 'build', 'sonnet').stdout)
        saved = (self.root / '.claude/tokalator-route.json').read_text()
        for bad in (['set', 'build', 'gpt'], ['set', 'nope', 'haiku'], ['max', '-1'], ['max'], ['x']):
            self.assertEqual(self.cli(*bad).returncode, 1)
        self.assertEqual((self.root / '.claude/tokalator-route.json').read_text(), saved)

    def test_settings_do_not_turn_routing_on(self):
        for change in (['max', '2'], ['set', 'build', 'sonnet']):
            self.assertIn('routing is off', self.cli(*change).stdout)
        self.assertIsNone(self.agent('anything'))
        on = self.cli('on').stdout
        self.assertIn('At most 2 agents', on)
        self.assertIn('model "sonnet"', on)

    def test_damaged_settings_are_reported_without_a_stack_trace(self):
        path = self.root / '.claude/tokalator-route.json'
        path.parent.mkdir()
        for text in ('{bad', 'null', '{"enabled": true}'):
            path.write_text(text)
            r = subprocess.run(['node', str(SCRIPT), '--hook'], input=json.dumps({'hook_event_name': 'PreToolUse', 'tool_input': {}}),
                               capture_output=True, text=True, env=self.env)
            self.assertEqual((r.returncode, r.stderr), (0, ''))
            self.assertIn('is damaged', json.loads(r.stdout)['systemMessage'])
            r = self.cli('status')
            self.assertEqual(r.returncode, 1)
            self.assertIn('is damaged', r.stderr)
            self.assertNotIn('    at ', r.stderr)


if __name__ == '__main__':
    unittest.main()
