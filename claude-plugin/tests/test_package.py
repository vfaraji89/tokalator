from pathlib import Path
import re
import subprocess
import unittest

PLUGIN = Path(__file__).parents[1]


class Package(unittest.TestCase):
    def test_referenced_files_are_committed(self):
        if subprocess.run(['git', 'check-ignore', '-q', 'mcp/server.mjs'], cwd=PLUGIN).returncode == 0:
            self.skipTest('mcp/ is built by scripts/export-public.mjs; CI runs this test on the export')
        tracked = set(subprocess.run(['git', 'ls-files'], cwd=PLUGIN, capture_output=True, text=True, check=True).stdout.splitlines())
        sources = [PLUGIN / '.mcp.json', PLUGIN / 'hooks/hooks.json', *(PLUGIN / 'commands').glob('*.md')]
        used = {path for f in sources for path in re.findall(r'\$\{CLAUDE_PLUGIN_ROOT\}/([\w./-]+)', f.read_text())}
        self.assertIn('mcp/server.mjs', used)
        used.update(f'hooks/{name}' for name in ('panel.tsx', 'draw.ts'))
        used.add('types/index.d.ts')
        used.add('mcp/node_modules/@anthropic-ai/tokenizer/claude.json')
        self.assertEqual(used - tracked, set())

    def test_commands_use_variables_claude_code_fills_in(self):
        for f in (PLUGIN / 'commands').glob('*.md'):
            self.assertNotRegex(f.read_text(), r'\$CLAUDE_', f.name)

    def test_command_descriptions_are_plain_yaml(self):
        for f in (PLUGIN / 'commands').glob('*.md'):
            description = re.search(r'^description: (.+)$', f.read_text(), re.M)[1]
            self.assertNotRegex(description, r': |^["\'\[{&*!|>%@`]| #', f.name)

    def test_no_top_level_bin(self):
        self.assertFalse((PLUGIN / 'bin').exists())


if __name__ == '__main__':
    unittest.main()
