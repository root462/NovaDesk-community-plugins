"""Real NovaDesk CLI contract tests, with an isolated home and fake local providers.
No model requests or real accounts. Requires novadesk on PATH.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

binary = shutil.which('novadesk')
if not binary:
    raise SystemExit('NovaDesk CLI is required; host tests were not run.')
root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='prota-novadesk-host-') as temp:
    home = Path(temp)
    env = dict(os.environ)
    # Set only the child process environment, never the invoking shell's HOME.
    env.update(HOME=temp, XDG_CONFIG_HOME=str(home / '.config'),
               XDG_CACHE_HOME=str(home / '.cache'), NOVADESK_ADDR='127.0.0.1:3499',
               NOVADESK_NO_ACCOUNTS='1', NOVADESK_PLUGIN_MARKET='off')
    env.pop('PI_CODING_AGENT_DIR', None)
    # Reuse a caller-supplied runtime, avoiding a fresh Bun download per sandbox.
    if shutil.which('bun'):
        env.setdefault('NOVADESK_BUN', shutil.which('bun'))

    def run(*args):
        p = subprocess.run([binary, *args], env=env, stdin=subprocess.DEVNULL,
                           capture_output=True, text=True, timeout=60)
        if p.returncode:
            # Do not print output: it can contain a generated agent key.
            raise AssertionError('NovaDesk command failed: ' + ' '.join(args) + ('\n' + p.stderr if args[:2] == ('provider', 'add') else ''))
        return p.stdout

    config = home / '.config/prota/novadesk-agent.json'
    config.parent.mkdir(parents=True)
    original = {'model': 'original/model', 'apiKey': 'original-fixture-key',
                'apiType': 'original-api', 'unrelated': {'keep': True}}
    config.write_text(json.dumps(original))
    print(run('--version').strip())
    run('plugin', 'add', str(root))
    assert 'prota' in run('agents').lower(), 'Agent was not registered'
    print('PASS plugin loading and agent discovery')

    for name, endpoint, expected, suffix in [
        ('fixture-chat', 'url', 'openai-completions', '/v1'),
        ('fixture-messages', 'anthropic', 'anthropic-messages', ''),
        ('fixture-responses', 'responses', 'openai-responses', '/v1'),
    ]:
        run('provider', 'add', name, endpoint + '=http://127.0.0.1:1/v1',
            'key=' + name + '-key', 'models=fixture-model', 'catalog=')
        run('prota', name + '/fixture-model')
        current = json.loads(config.read_text())
        assert current['model'] == name + '/fixture-model', current['model']
        assert current['managedBy'] == current['provider'] == 'novadesk'
        assert current['apiType'] == expected, current['apiType']
        assert current['baseURL'] == 'http://127.0.0.1:3499' + suffix, current['baseURL']
        assert current['apiKey'] and current['apiKey'] != original['apiKey']
        assert current['unrelated'] == original['unrelated']
        print('PASS real host protocol selection: ' + expected)

    run('group', 'add', 'Fixture Group', 'models=fixture-chat/fixture-model,fixture-responses/fixture-model')
    # Resolve the actual generated group id from the public model list.
    import re
    matches = re.findall(r'group/[a-zA-Z0-9_.-]+', run('models', 'prota'))
    assert matches, 'Routing group not offered'
    run('prota', matches[0])
    assert json.loads(config.read_text())['model'] == matches[0]
    print('PASS routing group exact ID')

    run('prota', 'default')
    assert json.loads(config.read_text()) == original, 'Disconnect did not restore original fields'
    print('PASS disconnect restores original fields and preserves unrelated settings')
    run('prota', 'fixture-chat/fixture-model')
    run('plugin', 'off', 'novadesk-agent-prota')
    assert json.loads(config.read_text()) == original, 'Disable did not restore config'
    run('plugin', 'on', 'novadesk-agent-prota')
    run('prota', 'fixture-chat/fixture-model')
    run('plugin', 'rm', 'novadesk-agent-prota')
    assert json.loads(config.read_text()) == original, 'Remove did not restore config'
    print('PASS plugin off/on/remove restoration')
    config.unlink()
    run('plugin', 'add', str(root))
    run('prota', 'fixture-responses/fixture-model')
    created = json.loads(config.read_text())
    assert created['model'] == 'fixture-responses/fixture-model'
    assert created['managedBy'] == 'novadesk'
    print('INFO host-created file mode: ' + oct(config.stat().st_mode & 0o777))
    config.chmod(0o600)
    run('prota', 'fixture-chat/fixture-model')
    print('INFO host-rewritten file mode after chmod 600: ' + oct(config.stat().st_mode & 0o777))
    run('plugin', 'rm', 'novadesk-agent-prota')
    assert not config.exists() or json.loads(config.read_text()) == {}
    print('PASS first-time file creation and absent-field restoration')
print('PASS isolated NovaDesk host tests; no real credentials or model requests used')
