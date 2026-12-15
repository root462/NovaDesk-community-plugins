"""Check the macOS fixture watchdog, input scope and output validation."""
import asyncio
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tool'))
import check_macos_select_semantics as check
from check_macos_select_semantics import run_fixture


class NativeFixtureProgressTest(unittest.TestCase):
    def run_child(self, source, **kwargs):
        return asyncio.run(run_fixture([sys.executable, '-uc', source], idle_timeout=2, **kwargs))

    def test_slow_transitions_keep_full_output_and_exit_status(self):
        result = self.run_child("""
import sys, time
for state in ('first', 'editable', 'final'):
    print('Checking ' + state)
    time.sleep(0.85)
print('native diagnostic', file=sys.stderr)
sys.exit(3)
""")
        self.assertEqual(result.returncode, 3)
        self.assertEqual(result.stdout.splitlines(), ['Checking first', 'Checking editable', 'Checking final'])
        self.assertEqual(result.stderr.strip(), 'native diagnostic')

    def test_repeating_the_same_state_times_out(self):
        with self.assertRaises(subprocess.TimeoutExpired) as failure:
            self.run_child("""
import sys, time
print('still waiting for the native field', file=sys.stderr)
for _ in range(9):
    print('Checking first')
    time.sleep(0.35)
""")
        self.assertIn(b'Checking first', failure.exception.stdout)
        self.assertIn(b'still waiting for the native field', failure.exception.stderr)

    def test_total_timeout_bounds_progressing_transitions(self):
        started = time.monotonic()
        with self.assertRaises(subprocess.TimeoutExpired) as failure:
            self.run_child("""
import time
for i in range(20):
    print(f'Checking state {i}')
    time.sleep(0.3)
""", total_timeout=1.1)
        self.assertLess(time.monotonic() - started, 3.0)
        self.assertIn(b'Checking state 0', failure.exception.stdout)

    def test_grandchild_holding_stderr_does_not_hang_timeout_cleanup(self):
        started = time.monotonic()
        with self.assertRaises(subprocess.TimeoutExpired) as failure:
            asyncio.run(run_fixture(
                [sys.executable, '-uc', """
import subprocess, sys, time
print('before stuck', file=sys.stderr, flush=True)
subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(2.5)'],
                 stdout=subprocess.DEVNULL, stderr=None, start_new_session=True)
print('Checking stuck')
time.sleep(10)
"""],
                idle_timeout=0.5,
                stderr_grace=0.3,
            ))
        self.assertLess(time.monotonic() - started, 2.0)
        self.assertIn(b'before stuck', failure.exception.stderr)


class FixtureInputScopeTest(unittest.TestCase):
    def init_repo(self, directory):
        def git(*args):
            subprocess.run(['git', *args], cwd=directory, check=True, capture_output=True)
        git('init', '-q')
        git('config', 'user.email', 'test@example.invalid')
        git('config', 'user.name', 'Test')
        (directory / 'README.md').write_text('base\n')
        git('add', 'README.md')
        git('commit', '-qm', 'base')
        base = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=directory, text=True).strip()
        return git, base

    def test_unrelated_changes_skip_fixture_build(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            git, base = self.init_repo(repo)
            (repo / 'runtime').mkdir()
            (repo / 'runtime/plugin.mjs').write_text('export {}\n')
            git('add', 'runtime/plugin.mjs')
            git('commit', '-qm', 'plugin change')
            self.assertFalse(check.inputs_changed_since(repo, base))

    def test_every_declared_fixture_input_triggers_a_run(self):
        self.assertTrue(check.FIXTURE_INPUTS)
        for path in check.FIXTURE_INPUTS:
            self.assertTrue((ROOT / path).is_file(), f'Missing declared fixture input: {path}')
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            git, base = self.init_repo(repo)
            target = repo / 'lib/select_field_semantics.dart'
            target.parent.mkdir(parents=True)
            target.write_text('// changed\n')
            git('add', str(target))
            git('commit', '-qm', 'semantics change')
            self.assertTrue(check.inputs_changed_since(repo, base))

    def test_missing_or_zero_base_fails_safe_and_runs(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            self.init_repo(repo)
            self.assertTrue(check.inputs_changed_since(repo, '0' * 40))
            self.assertTrue(check.inputs_changed_since(repo, 'not-a-commit'))


class CombinedOutputVerificationTest(unittest.TestCase):
    def test_combined_output_requires_selector_and_all_fields(self):
        lines = [
            'NATIVE_TEXT_FIELD_FRAME_AND_ROLE 1',
            'NATIVE_TEXT_FIELD_FRAME_AND_ROLE 1',
            'NATIVE_SELECTOR_SMOKE_PASS',
            *(f'NATIVE_FIELD_PASS {field}' for field in check.FIELDS),
        ]
        result = subprocess.CompletedProcess(['select_smoke'], 0, '\n'.join(lines) + '\n', '')
        self.assertEqual(check.combined_failures(result), [])

    def test_combined_output_reports_missing_field_or_ax_error(self):
        lines = [
            'NATIVE_TEXT_FIELD_FRAME_AND_ROLE 1',
            'NATIVE_TEXT_FIELD_FRAME_AND_ROLE 1',
            'NATIVE_SELECTOR_SMOKE_PASS',
            'NATIVE_FIELD_PASS calendar',
        ]
        missing = subprocess.CompletedProcess(['select_smoke'], 0, '\n'.join(lines) + '\n', '')
        self.assertTrue(check.combined_failures(missing))
        ax_error = subprocess.CompletedProcess(
            ['select_smoke'], 0,
            '\n'.join(lines + [f'NATIVE_FIELD_PASS {f}' for f in check.FIELDS[1:]]) + '\n',
            'Failed to update ui::AXTree\n',
        )
        self.assertTrue(check.combined_failures(ax_error))


if __name__ == '__main__':
    unittest.main()
