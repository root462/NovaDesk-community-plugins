"""Integration tests: synthetic local gateway, stub CLI, no external services."""
import asyncio
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock, Thread
import unittest
from unittest.mock import patch

import audit


class SmokeTests(unittest.TestCase):
    def exercise(self, *, corrupt_route=False):
        with TemporaryDirectory() as directory:
            data = Path(directory)
            usage = data / 'stub-usage.jsonl'
            usage.touch()
            sent = []
            mutex = Lock()

            class Handler(BaseHTTPRequestHandler):
                def log_message(self, *_args):
                    pass  # Synthetic HTTP traffic is asserted below, not printed.

                def do_POST(self):
                    request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                    with mutex:
                        sent.append(request)
                        response_id = 'synthetic-response-' + str(len(sent))
                        provider, _, model = request['model'].partition('/')
                        row = dict(callerKeyId='synthetic-caller', req=request['model'],
                                   response_id=response_id, status=200, provider=provider,
                                   model=model, served='wrong-model' if corrupt_route else model,
                                   effort=request['reasoning_effort'], route_id='synthetic-route')
                        audit.append(usage, row)
                    response = dict(id=response_id, model=model,
                                    choices=[{'index': 0, 'finish_reason': 'stop',
                                              'message': {'role': 'assistant',
                                                          'content': 'Synthetic local smoke-test sample.',
                                                          'reasoning_content': 'Synthetic local reasoning.'}}],
                                    usage=dict(prompt_tokens=12, completion_tokens=16))
                    payload = json.dumps(response).encode()
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.send_header('Content-Length', str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)

            server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            config = {**audit.DEFAULTS,
                      'gatewayUrl': f'http://127.0.0.1:{server.server_port}/v1',
                      'usageFile': str(usage),
                      'modelPairs': [dict(model='candidate/example', reference='reference/example')]}
            audit.write(data / 'settings.json', config)

            def fake_cli(*args, **_kwargs):
                if args[:2] == ('gateway-key', 'issue'):
                    return json.dumps(dict(id='synthetic-caller', key='synthetic-gateway-value'))
                if args[:2] == ('gateway-key', 'remove'):
                    return ''
                raise AssertionError('Smoke test must not run provider actions')

            try:
                with patch('audit.DATA', data), patch('audit.cli', side_effect=fake_cli) as cli, redirect_stdout(StringIO()):
                    asyncio.run(audit.run('probe' if corrupt_route else 'audit'))
                result = audit.lines(data / 'history.jsonl')[-1]
                self.assertFalse(audit.read(data / 'state.json', {})['running'])
                self.assertEqual(cli.call_count, 2)
                self.assertEqual(len(sent), 2 if corrupt_route else 500)
                self.assertEqual(result['requests'], len(sent))
                parameters = [{k: v for k, v in request.items() if k != 'model'} for request in sent]
                # All 25 prompts occur ten times on each side with the same sampling fields.
                candidate = [r for r in sent if r['model'].startswith('candidate/')]
                reference = [r for r in sent if r['model'].startswith('reference/')]
                normalized = lambda rows: sorted(json.dumps({k: v for k, v in r.items() if k != 'model'}, sort_keys=True) for r in rows)
                self.assertEqual(normalized(candidate), normalized(reference))
                self.assertTrue(parameters)
                return result
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)

    def test_complete_equality_run_with_local_stubs(self):
        result = self.exercise()
        self.assertTrue(result['valid'], result.get('errors'))
        self.assertEqual((result['n_audit'], result['n_reference']), (250, 250))
        self.assertEqual(result['p_value'], 1.0)
        self.assertFalse(result['significant'])
        self.assertEqual(result['tokens'], dict(prompt_tokens=6000, completion_tokens=8000))

    def test_route_mismatch_is_invalid_with_local_stubs(self):
        result = self.exercise(corrupt_route=True)
        self.assertFalse(result['valid'])
        self.assertFalse(result['significant'])


if __name__ == '__main__':
    unittest.main()
