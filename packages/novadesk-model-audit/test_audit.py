import asyncio
from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx
import audit


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.at = datetime(2030, 1, 1, tzinfo=timezone.utc)
        self.result = dict(model='candidate/example', reference='reference/example',
                           kind='audit', valid=True, significant=True, p_value=0.001)

    def test_routes_fail_closed(self):
        response = dict(requested='candidate/example', response_id='sample-id', status=200)
        route = dict(req='candidate/example', response_id='sample-id', status=200,
                     provider='candidate', model='example', served='example', effort='low')
        self.assertTrue(audit.verify_routes([route], [response])[0])
        for altered in [[], [{**route, 'provider': 'fallback'}], [{**route, 'served': 'other'}],
                        [{**route, 'response_id': 'different'}], [{**route, 'effort': 'none'}]]:
            self.assertFalse(audit.verify_routes(altered, [response])[0])

    def test_cooldown(self):
        state, alert, _ = audit.advance({}, self.result, audit.DEFAULTS, self.at)
        self.assertTrue(alert)
        self.assertFalse(audit.advance(state, self.result, audit.DEFAULTS, self.at + timedelta(hours=5))[1])
        self.assertTrue(audit.advance(state, self.result, audit.DEFAULTS, self.at + timedelta(hours=6))[1])

    def test_auto_disable_default_streak_and_reference_change(self):
        state, _, disable = audit.advance({}, self.result, audit.DEFAULTS, self.at)
        self.assertFalse(disable)
        self.assertFalse(audit.advance(state, self.result, audit.DEFAULTS, self.at)[2])
        config = {**audit.DEFAULTS, 'autoDisable': True}
        state, _, disable = audit.advance({}, self.result, config, self.at)
        self.assertFalse(disable)
        self.assertTrue(audit.advance(state, self.result, config, self.at)[2])
        self.assertFalse(audit.advance(state, {**self.result, 'reference': 'other/example'}, config, self.at)[2])
        state, _, _ = audit.advance(state, {**self.result, 'valid': False}, config, self.at)
        self.assertFalse(audit.advance(state, self.result, config, self.at)[2])
        self.assertFalse(audit.advance(state, {**self.result, 'kind': 'aa'}, config, self.at)[2])
        self.assertFalse(audit.advance({**state, 'disabledProviders': ['candidate']}, self.result, config, self.at)[2])

    def test_only_daily_request_cap(self):
        rows = [dict(event='sent', ts=self.at.isoformat()) for _ in range(10)]
        self.assertFalse(audit.budget_allowed(rows, 10, self.at))
        self.assertTrue(audit.budget_allowed(rows, 10, self.at + timedelta(days=1)))
        old = [dict(event='sent', ts=(self.at - timedelta(days=1)).isoformat())] * 6000
        self.assertTrue(audit.budget_allowed(old + rows, 4000, self.at))
        self.assertFalse(audit.budget_allowed(rows, 11, self.at, needed=2))

    def test_bad_success_response_is_not_a_sample(self):
        good = dict(choices=[{'message': {'content': 'Synthetic sample'}}],
                    usage={'prompt_tokens': 1, 'completion_tokens': 1})
        audit.validate_response(good)
        for bad in [{**good, 'error': 'unavailable'}, {**good, 'choices': []},
                    {**good, 'choices': [{'message': {'content': ''}}]},
                    {**good, 'usage': {'prompt_tokens': None, 'completion_tokens': 1}}]:
            with self.assertRaises(RuntimeError):
                audit.validate_response(bad)

    def test_optional_notifications_and_missing_secret_are_safe(self):
        output = StringIO()
        with patch('audit.httpx.Client') as client, redirect_stdout(output), redirect_stderr(output):
            self.assertTrue(audit.send_alert('Test', 'Synthetic test', audit.DEFAULTS)['skipped'])
            config = {**audit.DEFAULTS, 'notifications': dict(type='bark', url='https://example.invalid/push', secretEnv='AUDIT_TEST_SECRET')}
            with patch.dict('os.environ', {}, clear=True):
                result = audit.notify(self.result, config)
            self.assertFalse(result['ok'])
            self.assertIn('failed', result['error'])
            client.assert_not_called()
        self.assertEqual(output.getvalue(), '')

    def test_notification_secrets_are_read_each_time_and_errors_are_redacted(self):
        config = {**audit.DEFAULTS, 'notifications': dict(type='webhook', url='https://example.invalid/events', secretEnv='AUDIT_TEST_SECRET')}
        marker = 'synthetic-secret-marker'
        output = StringIO()
        with patch('audit.httpx.Client') as factory, redirect_stdout(output), redirect_stderr(output):
            client = factory.return_value.__enter__.return_value
            client.post.side_effect = [httpx.Response(200), httpx.ConnectError(marker), httpx.Response(403)]
            with patch.dict('os.environ', {'AUDIT_TEST_SECRET': 'synthetic-first-marker'}):
                self.assertTrue(audit.notify(self.result, config)['ok'])
            with patch.dict('os.environ', {'AUDIT_TEST_SECRET': marker}):
                result = audit.notify(self.result, config)
                self.assertFalse(result['ok'])
                self.assertNotIn(marker, str(result))
                self.assertFalse(audit.notify(self.result, config)['ok'])
            self.assertNotEqual(client.post.call_args_list[0].kwargs['headers'], client.post.call_args_list[1].kwargs['headers'])
        self.assertEqual(output.getvalue(), '')

    def test_configuration_and_equal_sampling_parameters(self):
        audit.validate_config(audit.DEFAULTS)
        for change in ({'autoDisable': 'false'}, {'modelPairs': [{'model': 'no-provider', 'reference': 'reference/example'}]},
                       {'dailyRequestLimit': 4001}, {'gatewayUrl': 'file:///not-an-endpoint'}):
            with self.assertRaises(RuntimeError):
                audit.validate_config({**audit.DEFAULTS, **change})
        params = audit.parameters(audit.DEFAULTS)
        self.assertEqual(params['extra']['reasoning_effort'], 'low')
        disabled = {**audit.DEFAULTS, 'sampling': {**audit.DEFAULTS['sampling'], 'thinking': False}}
        self.assertEqual(audit.parameters(disabled)['extra']['reasoning_effort'], 'none')

    def test_file_lock_excludes_another_run(self):
        with TemporaryDirectory() as directory, patch('audit.DATA', Path(directory)):
            with audit.lock('run'):
                with self.assertRaises(RuntimeError):
                    with audit.lock('run'):
                        self.fail('Second lock acquired')
            with audit.lock('run'):
                pass

    def test_changed_comparison_cannot_disable_a_previous_candidate(self):
        config = {**audit.DEFAULTS, 'modelPairs': [{'model': 'candidate/example', 'reference': 'reference/example'}]}
        params = audit.parameters(config)
        matches = lambda current: audit.comparison_is_current(current, 'candidate/example', 'reference/example', params, config['alpha'])
        self.assertTrue(matches(config))
        self.assertFalse(matches({**config, 'modelPairs': []}))
        self.assertFalse(matches({**config, 'alpha': 0.001}))
        self.assertFalse(matches({**config, 'sampling': {**config['sampling'], 'maxTokens': 128}}))

    def test_empty_configuration_does_not_issue_requests(self):
        with TemporaryDirectory() as directory, patch('audit.DATA', Path(directory)), patch('audit.cli') as cli:
            with self.assertRaisesRegex(RuntimeError, 'Configure at least one'):
                asyncio.run(audit.run('audit'))
            cli.assert_not_called()
            self.assertFalse(audit.read(Path(directory) / 'state.json', {})['running'])


if __name__ == '__main__':
    unittest.main()
