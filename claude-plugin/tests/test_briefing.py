import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

BIN = Path(__file__).resolve().parents[1] / 'bin'
GENERATOR = BIN / 'tokalator-generate'
BRIEF = BIN / 'tokalator-brief'


class BriefingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='briefing tests ')
        self.root = Path(self.temp.name) / 'repo'
        self.data = Path(self.temp.name) / 'plugin data'
        (self.root / 'billing').mkdir(parents=True)
        (self.root / 'billing/invoice.py').write_text(
            '"""Invoices and their totals."""\n'
            'def compute_invoice_total(lines):\n    """Sum line items with tax."""\n    return 0\n'
            'def apply_discount(total):\n    """Apply a customer discount."""\n    return total\n')
        (self.root / 'auth.ts').write_text('/** Check a session token. */\nexport function verifyToken() {}\n')
        (self.root / 'reports.ts').write_text('import { x } from "./auth";\nexport function monthlyReport() {}\n')
        env = self.env()
        subprocess.run([sys.executable, str(GENERATOR), str(self.root)], check=True, capture_output=True, env=env)

    def tearDown(self):
        self.temp.cleanup()

    def env(self, **extra):
        env = {k: v for k, v in os.environ.items()
               if k not in {'CLAUDE_PROJECT_DIR', 'TOKALATOR_BRIEFING', 'TOKALATOR_BRIEFING_CHARS'}}
        env['CLAUDE_PLUGIN_DATA'] = str(self.data)
        env.update(extra)
        return env

    def hook(self, event, **extra):
        event = {'session_id': 's1', 'cwd': str(self.root), **event}
        return subprocess.run([sys.executable, str(BRIEF), '--hook'], input=json.dumps(event),
                              capture_output=True, text=True, env=self.env(**extra))

    def spawn(self, prompt, subagent_type='Explore', **extra):
        return self.hook({'hook_event_name': 'PreToolUse', 'tool_name': 'Agent',
                          'tool_input': {'prompt': prompt, 'description': 'search',
                                         'subagent_type': subagent_type}}, **extra)

    def start(self, agent_type='Explore', agent_id='a1', **extra):
        return self.hook({'hook_event_name': 'SubagentStart', 'agent_type': agent_type, 'agent_id': agent_id}, **extra)

    def context(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        if not result.stdout.strip():
            return ''
        output = json.loads(result.stdout)
        self.assertEqual(output['hookSpecificOutput']['hookEventName'], 'SubagentStart')
        return output['hookSpecificOutput']['additionalContext']

    def pending_files(self):
        return list(self.data.rglob('*.pending'))

    def test_agent_call_is_untouched_and_prompt_not_stored(self):
        result = self.spawn('Find where the invoice total is computed. Secret customer note: ACME-42')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, '')  # no updatedInput, no permission decision
        [pending] = self.pending_files()
        stored = pending.read_text()
        self.assertIn('invoice', stored)
        self.assertNotIn('Find where the invoice total', stored)

    def test_subagent_gets_matching_slice_once(self):
        self.spawn('Find where compute_invoice_total adds tax')
        text = self.context(self.start())
        self.assertIn('billing/invoice.py', text)
        self.assertIn('compute_invoice_total', text)
        self.assertIn('L2', text)
        self.assertNotIn('verifyToken', text)
        self.assertEqual(self.context(self.start(agent_id='a2')), '')  # entry was claimed
        log = [json.loads(line) for line in next(self.data.rglob('briefings.jsonl')).read_text().splitlines()]
        self.assertEqual(log[0]['agent_id'], 'a1')
        self.assertEqual(log[0]['files'][0], 'billing/invoice.py')

    def test_claims_entry_of_matching_agent_type(self):
        self.spawn('Check how verifyToken validates a session token', subagent_type='Plan')
        self.spawn('Find the invoice discount logic', subagent_type='Explore')
        self.assertIn('apply_discount', self.context(self.start('Explore')))
        self.assertIn('verifyToken', self.context(self.start('Plan')))

    def test_plugin_scoped_agent_type(self):
        self.spawn('Review invoice totals', subagent_type='reviewer')
        self.assertIn('invoice', self.context(self.start('my-plugin:reviewer')))

    def test_ambiguous_entries_brief_nobody(self):
        self.spawn('invoice totals', subagent_type='Plan')
        self.spawn('session token', subagent_type='general-purpose')
        self.assertEqual(self.context(self.start('Explore')), '')

    def test_single_entry_without_type_match_is_used(self):
        self.spawn('invoice totals', subagent_type='general-purpose')
        self.assertIn('invoice', self.context(self.start('some-custom-agent')))

    def test_no_match_no_context(self):
        self.spawn('Translate the README into French')
        self.assertEqual(self.context(self.start()), '')

    def test_missing_maps_are_silent(self):
        (self.root / 'GLOSSARY.md').unlink()
        self.spawn('invoice totals')
        self.assertEqual(self.context(self.start()), '')

    def test_resume_without_pending_entry_is_silent(self):
        self.assertEqual(self.context(self.start()), '')

    def test_expired_entries_are_dropped(self):
        self.spawn('invoice totals')
        [pending] = self.pending_files()
        entry = json.loads(pending.read_text())
        entry['time'] = time.time() - 3600
        pending.write_text(json.dumps(entry))
        self.assertEqual(self.context(self.start()), '')
        self.assertEqual(self.pending_files(), [])

    def test_off_switch(self):
        self.spawn('invoice totals', TOKALATOR_BRIEFING='off')
        self.assertEqual(self.pending_files(), [])

    def test_other_tools_ignored(self):
        self.hook({'hook_event_name': 'PreToolUse', 'tool_name': 'Bash', 'tool_input': {'command': 'ls'}})
        self.assertEqual(self.pending_files(), [])

    def test_size_cap(self):
        for i in range(60):
            (self.root / f'invoice_part_{i}.py').write_text(
                ''.join(f'def invoice_step_{i}_{j}():\n    """Invoice step {j} of the invoice pipeline."""\n' for j in range(20)))
        subprocess.run([sys.executable, str(GENERATOR), str(self.root)], check=True, capture_output=True, env=self.env())
        self.spawn('invoice pipeline steps')
        text = self.context(self.start(TOKALATOR_BRIEFING_CHARS='1500'))
        self.assertTrue(text)
        self.assertLessEqual(len(text), 1500)
        self.spawn('invoice pipeline steps')
        self.assertLess(len(self.context(self.start(TOKALATOR_BRIEFING_CHARS='999999'))), 10_000)

    def test_preview(self):
        result = subprocess.run([sys.executable, str(BRIEF), '--root', str(self.root), '--preview',
                                 'where is monthlyReport'], capture_output=True, text=True, env=self.env())
        self.assertIn('reports.ts', result.stdout)
        self.assertIn('auth.ts', result.stdout)  # its import, listed with the file


if __name__ == '__main__':
    unittest.main()
