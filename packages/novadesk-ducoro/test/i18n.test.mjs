import assert from 'node:assert/strict';
import test from 'node:test';
import '../ui/i18n.js';
import '../ui/defaults.js';
import '../ui/model.js';
import '../ui/verification-tracker.js';
import { validateOptions } from '../lib/options.mjs';

const { format, languageFor, localizeVerificationRow, message, render, settingLabel, t, translate } = globalThis.DucoroI18n;

test('draft comparison fills new defaults and detects actual option changes', async () => {
  await globalThis.DucoroUIReady;
  const { matchesDraftBase, optionsForDisplay } = globalThis.DucoroUI;
  const baseline = optionsForDisplay({ botInstructions: { 'agt-a': 'First', 'agt-b': 'Second' } });
  const { planTrial, ...olderBase } = baseline;
  olderBase.botInstructions = { 'agt-b': 'Second', 'agt-a': 'First' };
  assert.equal(matchesDraftBase(olderBase, baseline), true);
  assert.equal(matchesDraftBase({ ...olderBase, connectionSlug: 'other' }, baseline), false);
  assert.equal(matchesDraftBase({ ...olderBase, botInstructions: {} }, baseline), false);
});

test('English workflow labels and accessibility names follow the host language', () => {
  for (const [source, expected] of [
    ['按资源反查 Bot', 'Find Bots by resource'],
    ['按名称或 ID 筛选 Bot', 'Filter Bots by name or ID'],
    ['对比两个 Bot', 'Compare two Bots'],
    ['选择试用 Bot', 'Select a trial Bot'],
    ['先让一个 Bot 试用', 'Try with one Bot'],
    ['推广到其余 Bot', 'Roll out to remaining Bots'],
    ['结束试用并恢复原方案', 'End trial and restore original plan'],
  ]) {
    assert.equal(translate(source, 'en-GB'), expected);
    assert.equal(translate(source, 'zh-Hant'), source);
  }
  assert.equal(render(settingLabel('planTrial'), 'en'), 'Plan trial');
  assert.equal(languageFor('fr-FR'), 'en');
});

test('verification text can be rendered in either language after being read from the service', () => {
  const missingEvidence = '缺少确认已撤销所需的 Ducoro 资源列表或原资源标识。';
  const row = {
    target: '校对助手',
    resource: { name: '术语检查' },
    message: '已读取配置并核验一致', missingEvidence,
    nextStep: '请在下一轮会话确认此资源已加载。',
    permissionEvidence: '正文与仅所有者可访问的文件权限均一致。',
  };
  const english = JSON.parse(JSON.stringify(localizeVerificationRow(row, 'en')));
  for (const field of ['message', 'missingEvidence', 'nextStep', 'permissionEvidence']) {
    assert.doesNotMatch(english[field], /[\u3400-\u9fff]/u);
    assert.equal(render(english[field + 'Message'], 'zh'), row[field]);
  }
  assert.equal(english.target, '校对助手');
  assert.deepEqual(english.resource, row.resource);
  assert.equal(render(message('试用方案「{0}」 · {1}', ['写作方案', '校对助手']), 'en'), 'Trial plan "写作方案" · 校对助手');
});

test('H35 & L14: DucoroI18n handles prototype keys, nullish t(), and newly added error/reason strings', () => {
  assert.equal(translate('toString', 'en'), 'toString');
  assert.equal(format('toString', [], 'en'), 'toString');
  assert.equal(t(undefined), '');
  assert.equal(t(null), '');

  const chineseKeys = [
    '请先取消保留标记，再删除此备份。',
    '全局范围当前不在同步目标中，原分配将撤销。',
    'Bot 已不存在，账户分配无法执行',
    '配置已损坏或包含无效字段',
    '无法读取检查点文件',
  ];
  for (const key of chineseKeys) {
    const en = translate(key, 'en');
    assert.notEqual(en, key);
    assert.doesNotMatch(en, /[\u3400-\u9fff]/u);
    assert.equal(translate(en, 'zh'), key);
  }

  for (const en of ['Invalid operation control', 'Operation changed; refresh the list']) {
    assert.equal(translate(en, 'en'), en);
    assert.doesNotMatch(en, /[\u3400-\u9fff]/u);
    const zh = translate(en, 'zh');
    assert.notEqual(zh, en);
    assert.equal(translate(zh, 'en'), en);
  }
});

test('H37 & M36: validateFields matches validateOptions on refs, comma names, and >256 targetAgents; matchesDraftBase ignores nested key order', async () => {
  await globalThis.DucoroUIReady;
  const { matchesDraftBase, optionsForDisplay, validateFields } = globalThis.DucoroUI;

  const manyTargets = Array.from({ length: 260 }, (_, i) => `agt-bot-${i}`);
  const validOptions = optionsForDisplay({
    modelCapabilityRefs: { 'gpt-4o': 'openai/gpt-4o', baseline: null },
    resourceAssignments: {
      'agt-bot-0': { mcp: ['Connector, Inc.'], skills: ['Skill, v2'] },
    },
    targetAgents: manyTargets,
  });
  assert.equal(validateFields(validOptions), validOptions);
  assert.deepEqual(validateOptions(validOptions), []);

  const baseA = optionsForDisplay({
    botPlansCatalog: {
      planA: { name: 'Plan A', model: 'baseline', mcp: ['m1'], skills: ['s1'] },
    },
    accountConnectors: {
      'agt-bot-0': {
        github: { allow: ['read_issue'], deny: ['delete_repo'] },
      },
    },
    resourceAssignments: {
      'agt-bot-0': { mcp: ['m1'], skills: ['s1'] },
    },
  });
  const baseB = optionsForDisplay({
    botPlansCatalog: {
      planA: { skills: ['s1'], mcp: ['m1'], model: 'baseline', name: 'Plan A' },
    },
    accountConnectors: {
      'agt-bot-0': {
        github: { deny: ['delete_repo'], allow: ['read_issue'] },
      },
    },
    resourceAssignments: {
      'agt-bot-0': { skills: ['s1'], mcp: ['m1'] },
    },
  });
  assert.equal(matchesDraftBase(baseB, baseA), true);
});

test('H32: DucoroVerificationTracker fast-fails on 403 and stops after maxRetries consecutive transient errors', async () => {
  const { track } = globalThis.DucoroVerificationTracker;

  let forbiddenPolls = 0;
  let forbiddenSleeps = 0;
  await assert.rejects(
    track({
      api: async path => {
        if (path === 'verification-start') return { running: true, rows: [] };
        forbiddenPolls += 1;
        throw Object.assign(new Error('Forbidden'), { status: 403 });
      },
      onUpdate: () => {},
      sleep: async () => { forbiddenSleeps += 1; },
      maxRetries: 5,
    }),
    err => err.status === 403,
  );
  assert.equal(forbiddenPolls, 1);
  assert.equal(forbiddenSleeps, 1);

  let transientPolls = 0;
  const updates = [];
  await assert.rejects(
    track({
      api: async path => {
        if (path === 'verification-start') return { running: true, rows: [] };
        transientPolls += 1;
        throw Object.assign(new Error('Service Unavailable'), { status: 503 });
      },
      onUpdate: update => updates.push(update),
      sleep: async () => {},
      maxRetries: 3,
    }),
    err => err.status === 503,
  );
  assert.equal(transientPolls, 3);
  assert.equal(updates.filter(u => u.connectionError).length, 2);
});
