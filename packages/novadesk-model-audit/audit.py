"""NovaDesk-managed equality runner; generated samples remain in memory only."""
from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from contextlib import contextmanager
from dataclasses import asdict
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import random
import re
import subprocess
import time
import uuid
from urllib.parse import urlsplit

import httpx
from whichmodel.client import Client
from whichmodel.equality import PROMPTS, Sample, chat_messages, generated, mmd_test

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
DEFAULTS = dict(intervalHours=24, jitterMinutes=60, dailyRequestLimit=4000,
                alpha=0.01, autoDisable=False, consecutiveRequired=2,
                gatewayUrl='http://127.0.0.1:3425/v1', novadeskCli='novadesk', usageFile='',
                modelPairs=[],
                sampling=dict(temperature=1.0, topP=1.0, maxTokens=96,
                              reasoningEffort='low', thinking=True),
                notifications=dict(type='none', url='', secretEnv=''))
NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def now():
    return datetime.now().astimezone()


def read(path, default):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return default


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    os.replace(tmp, path)


def append(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a', encoding='utf-8') as f:
        f.write(json.dumps(value, ensure_ascii=False) + '\n')
        f.flush()
        os.fsync(f.fileno())


def lines(path):
    if not path.exists():
        return []
    with path.open(encoding='utf-8') as f:
        return [json.loads(line) for line in f if line.strip()]


def settings():
    saved = read(DATA / 'settings.json', {})
    config = {**DEFAULTS, **saved}
    for field in ('sampling', 'notifications'):
        config[field] = {**DEFAULTS[field], **saved.get(field, {})}
    validate_config(config)
    return config


def validate_config(config):
    ranges = dict(intervalHours=(1, 168), jitterMinutes=(0, 240), dailyRequestLimit=(0, 4000),
                  consecutiveRequired=(2, 10))
    for field, (lower, upper) in ranges.items():
        if type(config[field]) is not int or not lower <= config[field] <= upper:
            raise RuntimeError('Invalid setting: ' + field)
    if type(config['autoDisable']) is not bool or type(config['alpha']) not in (int, float) or not 0.001 <= config['alpha'] <= 0.1:
        raise RuntimeError('Invalid autoDisable or alpha')
    if not isinstance(config['modelPairs'], list) or any(
            not isinstance(pair, dict) or set(pair) != {'model', 'reference'} or any(
                not isinstance(pair.get(k), str) or not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.-]*/[^\s\x00-\x1f\x7f]+', pair[k])
                for k in ('model', 'reference')) for pair in config['modelPairs']):
        raise RuntimeError('Model pairs must contain provider/model identifiers')
    sample = config['sampling']
    if (type(sample['thinking']) is not bool or sample['reasoningEffort'] not in ('none', 'low', 'medium', 'high') or
            type(sample['maxTokens']) is not int or not 1 <= sample['maxTokens'] <= 8192 or
            type(sample['temperature']) not in (int, float) or not 0 <= sample['temperature'] <= 2 or
            type(sample['topP']) not in (int, float) or not 0 < sample['topP'] <= 1):
        raise RuntimeError('Invalid sampling settings')
    notification = config['notifications']
    if notification['type'] not in ('none', 'bark', 'webhook') or not isinstance(notification['secretEnv'], str):
        raise RuntimeError('Invalid notification settings')
    if notification['secretEnv'] and not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', notification['secretEnv']):
        raise RuntimeError('secretEnv must be an environment variable name')
    if notification['type'] == 'bark' and not notification['secretEnv']:
        raise RuntimeError('Bark requires a secret environment variable name')
    urls = [config['gatewayUrl']]
    if notification['type'] != 'none':
        urls.append(notification['url'])
    for value in urls:
        try:
            url = urlsplit(value)
            valid = (url.scheme in ('http', 'https') and url.hostname and not url.username and not url.password
                     and not url.query and not url.fragment and not re.search(r'[\s\\]', value))
        except (TypeError, ValueError):
            valid = False
        if not valid:
            raise RuntimeError('Endpoints must be HTTP(S) URLs without embedded credentials')
    if not isinstance(config['novadeskCli'], str) or not config['novadeskCli'].strip() or not isinstance(config['usageFile'], str):
        raise RuntimeError('Invalid NovaDesk CLI or usage file setting')


def parameters(config):
    sample = config['sampling']
    return dict(max_tokens=sample['maxTokens'], temperature=sample['temperature'],
                extra=dict(top_p=sample['topP'],
                           reasoning_effort=sample['reasoningEffort'] if sample['thinking'] else 'none',
                           enable_thinking=sample['thinking'],
                           thinking={'type': 'enabled' if sample['thinking'] else 'disabled'}))


def usage_path(config):
    return Path(config['usageFile']).expanduser() if config['usageFile'] else Path.home() / '.config/novadesk/usage.jsonl'


def comparison_is_current(current, model, reference, params, alpha):
    return (current['alpha'] == alpha and parameters(current) == params and
            dict(model=model, reference=reference) in current['modelPairs'])


@contextmanager
def lock(name):
    """OS locks are released on crashes; daemon and manual runs share the run lock."""
    DATA.mkdir(exist_ok=True)
    with (DATA / (name + '.lock')).open('a+b') as f:
        if f.tell() == 0:
            f.write(b'0')
            f.flush()
        f.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError(name + ' already active') from None
        try:
            yield
        finally:
            f.seek(0)
            if os.name == 'nt':
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(f.fileno(), fcntl.LOCK_UN)


def cli(*args, config=None):
    config = config or settings()
    p = subprocess.run([config['novadeskCli'], *args], capture_output=True, text=True, encoding='utf-8',
                       timeout=40, creationflags=NO_WINDOW)
    if p.returncode:
        # CLI stderr may contain sensitive configuration: never propagate it.
        raise RuntimeError('NovaDesk command failed: ' + args[0])
    return p.stdout


def budget_allowed(records, limit, at, needed=1):
    today = at.date().isoformat()
    used_today = sum(r.get('event') == 'sent' and r['ts'][:10] == today for r in records)
    return used_today + needed <= limit


class Budget:
    def __init__(self, config):
        self.records = lines(DATA / 'requests.jsonl')
        self.config = config

    def check(self, needed=1):
        if not budget_allowed(self.records, self.config['dailyRequestLimit'], now(), needed):
            raise RuntimeError('Daily request budget exhausted')

    def sent(self, run_id, model):
        self.check()
        rec = dict(event='sent', ts=now().isoformat(), runId=run_id, model=model)
        append(DATA / 'requests.jsonl', rec)
        self.records.append(rec)


class StrictClient(Client):
    def _learn(self, error_body, sent):
        # Fair comparisons must fail rather than silently dropping sampling parameters.
        return None


def validate_response(payload):
    if payload.get('error') or not payload.get('choices'):
        raise RuntimeError('invalid completion response')
    message = payload['choices'][0].get('message') or {}
    if not any(isinstance(message.get(k), str) and message[k].strip()
               for k in ('content', 'reasoning_content', 'reasoning', 'thinking')):
        raise RuntimeError('empty completion response')
    usage = payload.get('usage') or {}
    if any(type(usage.get(k)) is not int or usage[k] < 0 for k in ('prompt_tokens', 'completion_tokens')):
        raise RuntimeError('invalid token usage')


async def collect_strict(client, params, *, probe=False):
    # Bounded workers cancel as a unit on failure; upstream collect schedules every job immediately.
    jobs = [(i, p) for i, p in enumerate(PROMPTS[:1] if probe else PROMPTS)
            for _ in range(1 if probe else 10)]
    random.shuffle(jobs)
    results = []
    async def worker():
        while jobs:
            i, prompt = jobs.pop()
            out = await client.chat(chat_messages(prompt), max_tokens=params['max_tokens'],
                                    temperature=params['temperature'], **params['extra'])
            results.append(Sample(i, generated(out.text, out.reasoning)))
    async with asyncio.TaskGroup() as group:
        for _ in range(min(4, len(jobs))):
            group.create_task(worker())
    return results


class MeteredTransport(httpx.AsyncBaseTransport):
    def __init__(self, budget, run_id):
        self.inner = httpx.AsyncHTTPTransport(retries=0, trust_env=False)
        self.budget, self.run_id = budget, run_id
        self.records = []

    async def handle_async_request(self, request):
        body = json.loads(request.content)
        self.budget.sent(self.run_id, body['model'])
        rec = dict(event='response', ts=now().isoformat(), runId=self.run_id,
                   requested=body['model'], status=None, prompt_tokens=0, completion_tokens=0)
        try:
            response = await self.inner.handle_async_request(request)
            await response.aread()
            rec['status'] = response.status_code
            if response.status_code == 200:
                payload = response.json()
                validate_response(payload)
                rec['response_id'] = payload.get('id')
                rec['response_model'] = payload.get('model')
                usage = payload.get('usage') or {}
                rec['usage_missing'] = not all(k in usage for k in ('prompt_tokens', 'completion_tokens'))
                rec['prompt_tokens'] = usage.get('prompt_tokens', 0)
                rec['completion_tokens'] = usage.get('completion_tokens', 0)
                rec['reasoning_tokens'] = (usage.get('completion_tokens_details') or {}).get('reasoning_tokens', 0)
                message = (payload.get('choices') or [{}])[0].get('message') or {}
                rec['has_reasoning'] = bool(message.get('reasoning_content') or message.get('reasoning') or
                                            message.get('thinking') or '<think>' in (message.get('content') or ''))
            return response
        finally:
            self.records.append(rec)
            append(DATA / 'requests.jsonl', rec)

    async def aclose(self):
        await self.inner.aclose()


def verify_routes(records, responses, effort='low'):
    """Only gateway-owned usage rows establish routing; response.model is not proof."""
    errors = []
    expected = Counter(r['requested'] for r in responses)
    observed = Counter(r.get('req') for r in records)
    if expected != observed or not records:
        errors.append('gateway usage count/request correlation failed')
    ids = [r.get('response_id') for r in responses]
    usage_ids = [r.get('response_id') for r in records]
    if not all(ids) or Counter(ids) != Counter(usage_ids):
        errors.append('gateway response-id correlation failed')
    for r in records:
        requested = r.get('req', '')
        provider, _, model = requested.partition('/')
        if r.get('provider') != provider or r.get('status') != 200:
            errors.append('unexpected provider or non-success route')
        if r.get('model') != model or r.get('served') not in (model, requested):
            errors.append('unexpected routed/served model')
    if any(r.get('status') != 200 or r.get('usage_missing') for r in responses):
        errors.append('request failure or missing token usage')
    if any(r.get('effort') != effort for r in records):
        errors.append('gateway used a different or unverified thinking effort')
    routes = [dict(provider=r.get('provider'), requested=r.get('req'), model=r.get('model'),
                   served=r.get('served'), count=n) for r, n in
              [(dict(zip(('provider', 'req', 'model', 'served'), k)), n) for k, n in
               Counter((r.get('provider'), r.get('req'), r.get('model'), r.get('served')) for r in records).items()]]
    return not errors, sorted(set(errors)), routes


def advance(state, result, config, at):
    state = json.loads(json.dumps(state))
    model = result['model']
    s = state.setdefault('models', {}).setdefault(model, {})
    significant = result.get('valid') and result.get('significant') and result.get('kind') == 'audit'
    comparison = [result.get('reference'), result.get('parameters'), config['alpha']]
    previous_streak = s.get('streak', 0) if s.get('comparison') == comparison else 0
    s['comparison'] = comparison
    s['streak'] = previous_streak + 1 if significant else 0
    alert = False
    if significant:
        last = s.get('lastAlert')
        alert = last is None or (at - datetime.fromisoformat(last)).total_seconds() >= 21600
        if alert:
            s['lastAlert'] = at.isoformat()
    disable = bool(config['autoDisable'] and significant and
                   s['streak'] >= config['consecutiveRequired'] and
                   model.partition('/')[0] not in state.get('disabledProviders', []))
    return state, alert, disable


def send_alert(title, body, config):
    notification = config['notifications']
    kind = notification['type']
    if kind == 'none':
        return {'ok': True, 'skipped': True, 'message': 'Notifications disabled'}
    secret = os.environ.get(notification['secretEnv'], '') if notification['secretEnv'] else ''
    if (kind == 'bark' or notification['secretEnv']) and not secret:
        return {'ok': False, 'error': 'Notification failed: secret environment variable is unavailable'}
    payload = dict(title=title, body=body, group='novadesk-model-audit')
    headers = {}
    if kind == 'bark':
        payload['device_key'] = secret
    elif secret:
        headers['Authorization'] = 'Bearer ' + secret
    try:
        with httpx.Client(trust_env=False, timeout=15) as client:
            response = client.post(notification['url'], json=payload, headers=headers)
        if 200 <= response.status_code < 300:
            return {'ok': True, 'message': f'Notification HTTP {response.status_code}'}
        return {'ok': False, 'error': f'Notification failed: HTTP {response.status_code}'}
    except httpx.HTTPError:
        # Neither exception text nor response bodies may expose the device key.
        return {'ok': False, 'error': 'Notification failed: transport error'}


def notify(result, config):
    return send_alert('NovaDesk Model Audit',
                      f"Model: {result['model']}; p={result['p_value']:.6g}; significant output-distribution difference.", config)


async def run_pair(model, reference, kind, config, budget, probe=False):
    run_id = uuid.uuid4().hex
    required = 2 if probe else 500
    budget.check(required)
    params = parameters(config)
    usage = usage_path(config)
    result = dict(id=run_id, ts=now().isoformat(), model=model, reference=reference,
                  kind=kind, valid=False, significant=False, parameters=params,
                  samples_per_prompt=1 if probe else 10, expected_requests=required)
    key = json.loads(cli('gateway-key', 'issue', '--ttl', '2h', '--name', 'model-audit-' + run_id,
                         '--models', ','.join(sorted({model, reference})), '--json', config=config))
    offset = 0
    transport = MeteredTransport(budget, run_id)
    clients = [StrictClient(config['gatewayUrl'], m, key['key'], retries=0, max_concurrency=4,
                            timeout=90, transport=transport) for m in (model, reference)]
    samples = None
    try:
        offset = usage.stat().st_size
        async with asyncio.TaskGroup() as group:
            tasks = [group.create_task(collect_strict(c, params, probe=probe)) for c in clients]
        samples = [t.result() for t in tasks]
    except Exception as exc:
        result['errors'] = ['sampling failed: ' + type(exc).__name__]
    finally:
        try:
            await transport.aclose()
        finally:
            try:
                cli('gateway-key', 'remove', key['id'], config=config)
            except Exception:
                result.setdefault('errors', []).append('temporary key cleanup failed; expires within 2h')
    # The gateway flushes usage on request completion. Bounded wait also covers its short write delay.
    records = []
    for attempt in range(6):
        with usage.open('rb') as f:
            f.seek(offset)
            raw = f.read().splitlines()
        records = []
        for line in raw:
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue  # Only a concurrent final partial line; the next read retries it.
            if rec.get('callerKeyId') == key['id']:
                records.append(rec)
        if len(records) >= len(transport.records):
            break
        await asyncio.sleep(1)
    valid, errors, routes = verify_routes(records, transport.records, params['extra']['reasoning_effort'])
    result['errors'] = result.get('errors', []) + errors
    result['routes'] = routes
    result['requests'] = len(transport.records)
    result['tokens'] = {k: sum(r.get(k, 0) for r in transport.records)
                        for k in ('prompt_tokens', 'completion_tokens')}
    result['route_ids'] = [r.get('route_id') for r in records]
    result['valid'] = bool(valid and not result['errors'] and samples is not None and len(transport.records) == required)
    if samples is not None:
        result['n_audit'], result['n_reference'] = map(len, samples)
        if not probe:
            result.update(asdict(mmd_test(*samples, alpha=config['alpha'], seed=random.randrange(2**32))))
            result['significant'] = result['valid'] and result['p_value'] < config['alpha']
    if kind == 'audit':
        current = settings()
        eligible = comparison_is_current(current, model, reference, params, config['alpha'])
        decision = result if eligible else {**result, 'significant': False}
        state, alert, disable = advance(read(DATA / 'state.json', {}), decision, current, now())
        if alert and current['notifications']['type'] != 'none':
            result['alert'] = notify(result, current)
        latest = settings()
        if (disable and latest['autoDisable'] is True and
                comparison_is_current(latest, model, reference, params, config['alpha'])):
            try:
                provider = model.partition('/')[0]
                cli('provider', 'off', provider, config=current)
                result['action'] = 'provider off ' + provider
                state.setdefault('disabledProviders', []).append(provider)
            except RuntimeError:
                result['action'] = 'provider off failed'
        write(DATA / 'state.json', state)
    append(DATA / 'history.jsonl', result)
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return result


async def run(kind):
    with lock('run'):
        config = settings()
        state = read(DATA / 'state.json', {})
        state.update(running=True, lastError=None)
        write(DATA / 'state.json', state)
        try:
            budget = Budget(config)
            pairs = [(pair['model'], pair['reference']) for pair in config['modelPairs']]
            if not pairs:
                raise RuntimeError('Configure at least one provider/model pair before running')
            if kind == 'calibrate':
                pairs = [(b, b) for _, b in pairs for _ in range(2)]
            for a, b in pairs:
                await run_pair(a, b, 'aa' if kind == 'calibrate' else kind,
                               config, budget, probe=kind == 'probe')
        except Exception as exc:
            state = read(DATA / 'state.json', {})
            for model_state in state.get('models', {}).values():
                model_state['streak'] = 0
            state['lastError'] = type(exc).__name__ + ': ' + str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__
            write(DATA / 'state.json', state)
            raise
        finally:
            state = read(DATA / 'state.json', {})
            state['running'] = False
            if kind == 'audit':
                state['nextRun'] = (now() + timedelta(hours=config['intervalHours'],
                                   minutes=random.uniform(0, config['jitterMinutes']))).isoformat()
            write(DATA / 'state.json', state)


def daemon():
    with lock('daemon'):
        try:
            with lock('run'):
                previous = read(DATA / 'state.json', {})
                if previous.get('running'):
                    for model_state in previous.get('models', {}).values():
                        model_state['streak'] = 0
                    previous['lastError'] = 'Previous run was interrupted; consecutive counts reset'
                previous['running'] = False
                write(DATA / 'state.json', previous)
        except RuntimeError:
            pass  # An actual run owns the lock; its status remains authoritative.
        state = read(DATA / 'state.json', {})
        if not state.get('nextRun'):
            state['nextRun'] = (now() + timedelta(hours=settings()['intervalHours'],
                               minutes=random.uniform(0, settings()['jitterMinutes']))).isoformat()
            write(DATA / 'state.json', state)
        previous_settings = settings()
        while True:
            state = read(DATA / 'state.json', {})
            current_settings = settings()
            if current_settings != previous_settings and not state.get('running'):
                try:
                    with lock('run'):
                        state = read(DATA / 'state.json', {})
                        state['nextRun'] = (now() + timedelta(hours=current_settings['intervalHours'],
                                           minutes=random.uniform(0, current_settings['jitterMinutes']))).isoformat()
                        write(DATA / 'state.json', state)
                    previous_settings = current_settings
                except RuntimeError:
                    pass
            if now() >= datetime.fromisoformat(state['nextRun']):
                try:
                    asyncio.run(run('audit'))
                except Exception:
                    pass  # lastError is persisted by run; retry follows the next scheduled interval.
            time.sleep(30)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['run', 'audit', 'calibrate', 'probe', 'daemon'])
    args = parser.parse_args()
    if args.command == 'daemon':
        daemon()
    else:
        asyncio.run(run('audit' if args.command == 'run' else args.command))
