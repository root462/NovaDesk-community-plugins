import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { HistoryScope, parseHistory, redact } from '../lib/history.mjs';
import { parseSourceReview, finalizeSingleReview, parseJointReview, applyPolish, mergeSourceStats, toMarkdown } from '../lib/review.mjs';
import { exportHtml, normalizeReviewMeta, saveReview, getReview, listReviews, defaultAnnualYear, settings } from '../lib/store.mjs';
import { resolveJobRange } from '../lib/server.mjs';
import { fixtures, rawResult } from './fixtures.mjs';

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'melete-unit-'));

test('range, source scope, paging, and exact evidence', async () => {
  const root = await temp();
  try {
    const range = await fixtures(root);
    const s = new HistoryScope({ source: 'dsh', root, ...range });
    assert.equal(s.list().total, 2);
    assert.throws(() => s.read({ sessionId: '../other' }), /scope/);
    assert.throws(() => s.read({ sessionId: 'dsh-fixture-1', offset: -1 }), /page/);
    const page = s.read({ sessionId: 'dsh-fixture-1', limit: 1 });
    assert.equal(page.nextOffset, 1);
    assert.equal(s.list().readMessages, 1);
    assert.equal(s.evidence({ sessionId: 'dsh-fixture-1', seq: 1, quote: page.items[0].text }).verified, true);
    assert.equal(s.evidence({ sessionId: 'dsh-fixture-2', seq: 1, quote: page.items[0].text }).verified, false);
    assert.equal(new HistoryScope({ source: 'dsh', root, since: range.until + 1, until: range.until + 1000 }).list().total, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('concatenated DSH zstd frames preserve events and reject truncated frames', async () => {
  const root = await temp();
  try {
    const range = await fixtures(root);
    const p = path.join(root, 'project/session-1/session.v4.jsonl');
    const lines = (await fs.readFile(p, 'utf8')).trim().split('\n');
    const compressed = Buffer.concat(lines.map(l => zstdCompressSync(Buffer.from(l + '\n'))));
    await fs.writeFile(p + '.zstd', compressed);
    const s = parseHistory(p + '.zstd', 'dsh', range);
    assert.equal(s.events.length, 2);

    const original = await fs.readFile(p);
    const cut = original.indexOf(Buffer.from('请')) + 1;
    const first = zstdCompressSync(original.subarray(0, cut));
    const second = zstdCompressSync(original.subarray(cut));
    await fs.writeFile(p + '.zstd', Buffer.concat([first, second]));
    assert.equal(parseHistory(p + '.zstd', 'dsh', range).events.length, 2);
    for (let end = 1; end < first.length; end++) {
      await fs.writeFile(p + '.zstd', first.subarray(0, end));
      assert.throws(() => parseHistory(p + '.zstd', 'dsh', range));
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Codex response item history remains in its own source and symlink is ignored', async () => {
  const root = await temp(), other = await temp();
  try {
    const range = await fixtures(root, 'codex');
    const s = new HistoryScope({ source: 'codex', root, ...range });
    assert.equal(s.list().total, 2);
    assert.equal(s.read({ sessionId: 'codex-fixture-2' }).items[0].seq, 2);
    assert.equal(new HistoryScope({ source: 'dsh', root, ...range }).list().total, 0);

    await fixtures(other, 'dsh');
    await fs.symlink(path.join(other, 'project'), path.join(root, 'linked'));
    assert.equal(new HistoryScope({ source: 'dsh', root, ...range }).list().total, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(other, { recursive: true, force: true });
  }
});

test('HistoryScope.signals extracts correction triplets, tool errors, and marks turns as read', async () => {
  const root = await temp();
  try {
    const now = Date.now();
    const dir = path.join(root, 'project/session-sig');
    await fs.mkdir(dir, { recursive: true });
    const rows = [
      { type: 'session', version: 4, id: 'sig-1', createdAt: now - 60000, cwd: '/tmp/sig-proj', delegationDepth: 0 },
      { type: 'assistant/message', seq: 1, time: now - 50000, data: { message: { content: [{ type: 'text', text: '我顺手把另外三个无关模块也改了。' }] } } },
      { type: 'user/message', seq: 2, time: now - 40000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '停一下，我没让你改别的模块，先撤回。' }] } },
      { type: 'assistant/message', seq: 3, time: now - 30000, data: { message: { content: [{ type: 'text', text: '好的，我先停下来核对。不过这里有依赖冲突。' + '补充说明。'.repeat(60) }] } } },
      { type: 'tool/result', seq: 4, time: now - 25000, data: { error: 'ENOENT missing file' } },
      { type: 'assistant/message', seq: 5, time: now - 20000, data: { message: { content: [{ type: 'text', text: '报错了，我换个思路重查。' }] } } },
    ];
    await fs.writeFile(path.join(dir, 'session.v4.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    const scope = new HistoryScope({ source: 'dsh', root, since: now - 120000, until: now });
    const sig = scope.signals({ maxChars: 6000 });
    assert.ok(sig.count >= 2);
    assert.ok(sig.items.some(i => i.kind === 'correction'));
    assert.ok(sig.items.some(i => i.kind === 'tool_failure'));
    assert.ok(scope.readSeqs.get('sig-1')?.has(2));
    assert.equal(scope.evidence({ sessionId: 'sig-1', seq: 2, quote: '停一下，我没让你改别的模块' }).verified, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('verification enforces read evidence, user-only self domain, no intention = no experiments, and excludes self from exportHtml', async () => {
  const root = await temp();
  try {
    const range = await fixtures(root);
    const s = new HistoryScope({ source: 'dsh', root, ...range });
    const raw = rawResult(s);
    // Inject an AI reply into self domain: must be stripped by cleanCard(domain='I')
    raw.self.push({
      dimension: 'I1.1',
      title: '误用AI回复测试',
      body: '这条引用了AI回复，必须被拦截。',
      evidence: [{ sessionId: 'dsh-fixture-2', seq: 2, quote: '我会先核对 DSH_MARKER_2 的出处' }],
    });
    const stage1 = parseSourceReview(JSON.stringify(raw), s, { intention: '', language: 'zh' });
    assert.equal(stage1.self.length, 1); // only user-authored one survived
    const r = finalizeSingleReview(stage1, { id: 'example', createdAt: Date.now(), range, intention: '', language: 'zh' });
    assert.equal(r.mirrors.length, 1);
    assert.deepEqual(r.experiments, []);
    assert.equal(r.meta.schema, 'melete.novadesk.review@2');
    assert.equal(r.meta.lens, 'melete-official@0.5.3');
    assert.equal(r.meta.rhythmDetail.hours_24.length, 24);
    assert.equal(r.meta.rhythmDetail.monthly_intensity.length, 12);
    assert.ok(r.meta.shareStats.activeDays >= 1);

    const html = exportHtml(r);
    assert(!html.includes('dsh-fixture-1'));
    assert(!html.includes('/tmp/fictitious'));
    assert(html.includes('<details class="envelope">'));
    assert(html.includes('你在意信息是否站得住')); // Domain I included by default in sealed envelope
    const publicOnlyHtml = exportHtml(r, { includeSelf: false });
    assert(!publicOnlyHtml.includes('你在意信息是否站得住'));
    assert(!publicOnlyHtml.includes('AI 判断并不准确'));

    raw.mirrors[0].evidence[0].quote = '根本没有出现的句子';
    raw.ai_side.mirrors = [];
    raw.self = [];
    assert.throws(() => parseSourceReview(JSON.stringify(raw), s, { intention: '', language: 'zh' }), /no-verified-evidence/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('joint verification recomputes deterministic source badges, rejects cross-source forgery, and applies polish safely', async () => {
  const rootD = await temp(), rootC = await temp();
  try {
    const rD = await fixtures(rootD, 'dsh');
    const rC = await fixtures(rootC, 'codex');
    const sD = new HistoryScope({ source: 'dsh', root: rootD, ...rD });
    const sC = new HistoryScope({ source: 'codex', root: rootC, ...rC });
    const st1D = parseSourceReview(JSON.stringify(rawResult(sD)), sD, { intention: '', language: 'zh' });
    const st1C = parseSourceReview(JSON.stringify(rawResult(sC)), sC, { intention: '', language: 'zh' });
    const stage1BySource = { dsh: st1D, codex: st1C };

    // Deliberately claim wrong source on evidence and add a fabricated quote
    const synthPayload = {
      title: '双源联合复盘',
      prelude: '跨越两个工具的真实协作轨迹。',
      mirrors: [{
        dimension: 'H2.2',
        title: '在两个工具里都先要求核对',
        body: '不论用哪家工具，你都会先把核对标准立在前面，这是稳定习惯。',
        mechanism: '跨工具一致的前置校验。',
        glossary: [],
        judgment: '核对习惯稳定存在。',
        counterHypothesis: '可能样本均属同类型工程问题。',
        sources: ['codex'], // intentionally wrong; should be recomputed to ['dsh', 'codex']
        evidence: [
          { source: 'dsh', sessionId: st1D.mirrors[0].evidence[0].sessionId, seq: st1D.mirrors[0].evidence[0].seq, quote: st1D.mirrors[0].evidence[0].quote },
          { source: 'codex', sessionId: st1C.mirrors[0].evidence[0].sessionId, seq: st1C.mirrors[0].evidence[0].seq, quote: st1C.mirrors[0].evidence[0].quote },
          { source: 'dsh', sessionId: st1C.mirrors[0].evidence[0].sessionId, seq: 1, quote: '跨源造假引文' },
        ],
      }],
      ai_side: { mirrors: [st1D.ai_side.mirrors[0], st1C.ai_side.mirrors[0]], notesBySource: { dsh: 'DSH先查后答', codex: 'Codex先跑后报' } },
      society: [],
      self: [],
      advice: { H: [{ title: '保持', body: '继续保持。' }], A: [], S: [], I: [] },
      question: '下一步看什么？',
    };

    const joint = parseJointReview(JSON.stringify(synthPayload), stage1BySource, {
      id: 'joint-1', createdAt: Date.now(), range: rD, intention: '', language: 'zh', synthesizer: 'dsh', isolateSelfObservation: true,
    });
    assert.deepEqual(joint.mirrors[0].sources, ['dsh', 'codex']);
    assert.equal(joint.mirrors[0].evidence.length, 2);
    // Isolate self observation (Option A): self kept per source locally
    assert.equal(joint.self.length, 2);
    assert.deepEqual(joint.self[0].sources, ['dsh']);
    assert.deepEqual(joint.self[1].sources, ['codex']);

    const polished = applyPolish(joint, JSON.stringify({
      title: '精炼总标题',
      summary: '精炼总评',
      question: '收束之问？',
      annotations: [{ id: 'H1', highlight: '先把核对标准立在前面', maximId: 'm1' }],
    }), { enabled: true, language: 'zh', quotes: [], inputCards: [{ id: 'H1', body: joint.mirrors[0].body }] });
    assert.equal(polished.mirrors[0].highlight, '先把核对标准立在前面');
    assert.equal(polished.mirrors[0].maxim.from, '《论语·为政》 / Analects');
  } finally {
    await fs.rm(rootD, { recursive: true, force: true });
    await fs.rm(rootC, { recursive: true, force: true });
  }
});

test('secrets, markup safety, and legacy @1 review compatibility', () => {
  assert(!redact('sk-abcdefghijklmnopqrstuvwxyz123456').includes('abcdefghijklmnopqrstuvwxyz'));
  assert(!redact('a@b.com 13800138000').includes('a@b.com'));
  const legacy = {
    title: '<script>alert(1)</script>',
    meta: { id: 'old-1', language: 'zh', createdAt: Date.now(), source: 'dsh' },
    mirrors: [], society: [], question: '<img src=x>', ai_side: { mirrors: [] },
  };
  const normMeta = normalizeReviewMeta(legacy);
  assert.deepEqual(normMeta.sources, ['dsh']);
  assert.equal(normMeta.mode, 'single');
  const html = exportHtml(legacy);
  assert(!html.includes('<script>'));
  assert(html.includes('&lt;script&gt;'));
  assert(html.includes('prefers-color-scheme:dark'));
});

test('annual March 1 rule, >90d uniform sampling, full-range stats, MD dual write/fallback, and hideProjects export', async () => {
  assert.equal(defaultAnnualYear(new Date(2026, 1, 28)), 2025);
  assert.equal(defaultAnnualYear(new Date(2026, 2, 1)), 2026);
  const janRange = resolveJobRange({ rangeKind: 'year' }, new Date(2026, 1, 15).getTime());
  assert.equal(janRange.year, 2025);

  const root = await temp();
  const dataDir = await temp();
  try {
    // Build 30 DSH sessions spanning 180 days with tool calls across different hours & months
    const baseMs = Date.UTC(2026, 0, 10, 21, 30);
    for (let i = 0; i < 30; i++) {
      const t = baseMs + i * 6 * 86400_000;
      const dir = path.join(root, `proj-alpha/session-${i}`);
      await fs.mkdir(dir, { recursive: true });
      const rows = [
        { type: 'session', version: 4, id: `sess-${String(i).padStart(2, '0')}`, createdAt: t, cwd: '/tmp/proj-alpha', delegationDepth: 0 },
        { type: 'request/context', seq: 1, time: t + 100, data: { provider: 'ds', model: 'chat-1' } },
        { type: 'user/message', seq: 2, time: t + 200, data: { source: { kind: 'user' }, content: [{ type: 'text', text: `第 ${i} 段在 proj-alpha 和星火项目中核对输入` }] } },
        { type: 'tool/call', seq: 3, time: t + 300, data: { callId: `c${i}`, name: i % 2 === 0 ? 'read_file' : 'edit_file', arguments: '{}' } },
        { type: 'assistant/message', seq: 4, time: t + 400, data: { message: { content: [{ type: 'text', text: '收到，已核对。' }] } } },
      ];
      await fs.writeFile(path.join(dir, 'session.v4.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    }

    const scope = new HistoryScope({ source: 'dsh', root, since: baseMs - 1000, until: baseMs + 200 * 86400_000, maxSessions: 24 });
    const manifest = scope.list();
    assert.equal(manifest.total, 30);
    assert.equal(manifest.included, 24);
    // Uniform sampling across >90 days retains earliest and latest sessions
    const ids = scope.sessions.map(s => s.id);
    assert(ids.includes('sess-00'));
    assert(ids.includes('sess-29'));

    // Zero-token stats cover all 30 sessions, not capped at 24
    const st = scope.stats();
    assert.equal(st.shareStats.sessions, 30);
    assert.equal(st.shareStats.toolCalls, 30);
    assert.equal(st.shareStats.activeDays, 30);
    assert.equal(st.rhythmDetail.hours_24.length, 24);
    assert.equal(st.rhythmDetail.monthly_intensity.length, 12);
    assert.equal(st.toolbox.caps.look.calls, 15);
    assert.equal(st.toolbox.caps.change.calls, 15);
    assert.deepEqual(st.shareStats.projects, ['proj-alpha']);

    const merged = mergeSourceStats({ dsh: st, codex: st });
    assert.equal(merged.shareStats.sessions, 60);
    assert.equal(merged.shareStats.activeDays, 30);

    // JSON + Markdown dual write & Markdown fallback when JSON removed
    const rev = {
      title: '在 proj-alpha 与星火项目中的年度合作',
      prelude: '这一年在 proj-alpha 坚持先核对。',
      mirrors: [{ dimension: 'H2.2', title: '核对 proj-alpha', body: '在「proj-alpha」和星火项目中每次都跑检查。', mechanism: '前置核验。', glossary: [{ term: '前置核验', definition: '先查再定' }], judgment: '稳健。', counterHypothesis: '风险高时才如此。', evidence: [], ask: '下一步呢？' }],
      ai_side: { mirrors: [], note_to_ai: '' },
      society: [],
      self: [],
      advice: { H: [{ title: '继续', body: '在 proj-alpha 保持。' }], A: [], S: [], I: [] },
      question: '明年想把什么留在手里？',
      experiments: [],
      meta: { id: 'abcdef0123456789abcdef01', createdAt: Date.now(), source: 'dsh', sources: ['dsh'], rangeKind: 'year', year: 2026, shareStats: st.shareStats, language: 'zh' },
    };
    const md = toMarkdown(rev);
    assert(md.includes('year: 2026'));
    assert(md.includes('前置核验'));
    await saveReview(rev, md, dataDir);

    const htmlDefault = exportHtml(rev);
    assert(htmlDefault.includes('proj-alpha'));
    assert(htmlDefault.includes('星火项目'));

    const htmlHidden = exportHtml(rev, { hideProjects: true });
    assert(!htmlHidden.includes('proj-alpha'));
    assert(!htmlHidden.includes('星火项目'));
    assert(htmlHidden.includes('某项目'));

    // Remove .json and verify MD fallback works in getReview & listReviews
    await fs.rm(path.join(dataDir, 'reviews', `${rev.meta.id}.json`));
    const list = await listReviews(dataDir);
    assert.equal(list.length, 1);
    assert.equal(list[0].format, 'markdown');
    const fallbackRev = await getReview(rev.meta.id, dataDir);
    assert.equal(fallbackRev.format, 'markdown');
    assert(fallbackRev.markdown.includes('在 proj-alpha 保持'));

    const cfg = await settings({ rangeKind: 'year', year: 2026 }, dataDir);
    assert.equal(cfg.rangeKind, 'year');
    assert.equal(cfg.year, 2026);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('model changes are linked to individual replies and conflicting turn metadata stays unknown', async () => {
  const root = await temp();
  try {
    const at = new Date('2026-02-09T09:00:00Z').toISOString();
    const range = { since: 0, until: Date.parse(at) + 1 };
    const p = path.join(root, 'fixture.jsonl');
    const row = (type, payload) => ({ type, timestamp: at, payload });
    const model = (turn_id, name) => row('turn_context', { turn_id, model: name });
    const reply = (turn_id, text) => row('response_item', {
      type: 'message', role: 'assistant', turn_id, content: [{ type: 'output_text', text }],
    });
    await fs.writeFile(p, [
      row('session_meta', { id: 'fixture-models' }),
      model('a', 'FixtureAlpha'), reply('a', 'The synthetic first reply.'),
      model('b', 'FixtureBeta'), reply('b', 'The synthetic second reply.'),
      reply(undefined, 'The synthetic unlinked reply.'),
      model('c', 'FixtureAlpha'), model('c', 'FixtureBeta'), reply('c', 'The synthetic ambiguous reply.'),
    ].map(o => JSON.stringify(o)).join('\n'));
    const parsed = parseHistory(p, 'codex', range);
    assert.deepEqual(parsed.events.map(e => e.identity?.model), ['FixtureAlpha', 'FixtureBeta', undefined, undefined]);
    assert.deepEqual(parsed.meta.modelTimeline.map(e => e.seq), [2, 4, 7, 8]);
    const review = { meta: { language: 'en' }, ai_side: { mirrors: [{
      dimension: 'A1.1', title: 'Synthetic observation', body: 'FixtureAlpha verified. FixtureUnknown had missing data.',
      evidence: [{ source: 'codex', identity: parsed.events[0].identity }, { identity: { model: 'FixtureUnknown' } }],
    }] }, chapterQuestions: { I: 'Private fixture marker' } };
    assert.doesNotMatch(exportHtml(review, { includeSelf: false }), /FixtureAlpha|FixtureUnknown|Private fixture marker/);
    assert.match(exportHtml(review, { showVerifiedSources: true, includeSelf: false }), /Codex · FixtureAlpha/);
    assert.doesNotMatch(exportHtml(review, { showVerifiedSources: true, includeSelf: false }), /FixtureUnknown|Private fixture marker/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});


test('NovaDesk supports Korean settings, 9-language changelogs, and short-ref [E01] joint synthesis with anti-cross-ref check', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const { dirname, join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { buildSynthesisPrompt } = await import('../lib/review.mjs');

  const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  assert.equal(existsSync(join(pkgRoot, 'CHANGELOG.md')), true);
  assert.match(readFileSync(join(pkgRoot, 'CHANGELOG.md'), 'utf8'), /0\.3\.1/);
  for (const code of ['zh', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
    const file = join(pkgRoot, 'changelog', `${code}.md`);
    assert.equal(existsSync(file), true, `missing NovaDesk changelog/${code}.md`);
    assert.match(readFileSync(file, 'utf8'), /0\.3\.1/);
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-novadesk-ko-'));
  try {
    await settings({ language: 'ko' }, dir);
    assert.equal((await settings(null, dir)).language, 'ko');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }

  const stage1 = {
    dsh: {
      scope: 'DSH',
      coverage: { total: 1, included: 1, readSessions: 1, messages: 1, readMessages: 1, clippedMessages: 0, unreadable: 0, capped: false, sessions: [] },
      readSessionIds: ['s1'],
      mirrors: [{
        dimension: 'H1.1', title: 'Clear spec', body: 'Wrote clear spec.',
        evidence: [{ source: 'dsh', sessionId: 's1', seq: 1, who: 'user', quote: 'Please write a clear specification first' }],
      }],
      ai_side: { mirrors: [], note_to_ai: '' },
      society: [], self: [], advice: { H: [], A: [], S: [], I: [] }, chapterQuestions: {}, experiments: [], limitations: [],
    },
    codex: {
      scope: 'Codex',
      coverage: { total: 1, included: 1, readSessions: 1, messages: 1, readMessages: 1, clippedMessages: 0, unreadable: 0, capped: false, sessions: [] },
      readSessionIds: ['s2'],
      mirrors: [{
        dimension: 'H2.1', title: 'Verified build', body: 'Ran tests.',
        evidence: [{ source: 'codex', sessionId: 's2', seq: 2, who: 'user', quote: 'Run unit tests before reporting done' }],
      }],
      ai_side: { mirrors: [], note_to_ai: '' },
      society: [], self: [], advice: { H: [], A: [], S: [], I: [] }, chapterQuestions: {}, experiments: [], limitations: [],
    },
  };
  stage1.dsh.self.push({
    dimension: 'I1', title: 'Private observation', body: 'Private detail',
    evidence: [{ source: 'dsh', sessionId: 's1', seq: 98, who: 'user', quote: 'PRIVATE_CONTEXT' }],
  });
  const isolatedPrompt = buildSynthesisPrompt({ stage1BySource: stage1, synthesizer: 'dsh', isolateSelfObservation: true });
  assert.doesNotMatch(isolatedPrompt, /PRIVATE_CONTEXT/);
  const prompt = buildSynthesisPrompt({ stage1BySource: stage1, synthesizer: 'dsh', language: 'ko' });
  assert.match(prompt, /한국어/);
  assert.match(prompt, /"id":"E01"/);
  assert.match(prompt, /"ref":"E02"/);

  const joint = parseJointReview(JSON.stringify({
    title: 'Joint KO', prelude: 'Summary', scope: 'Both',
    mirrors: [
      {
        dimension: 'H1.1', title: 'Valid short ref card', body: 'Combined body.',
        evidence: [
          { id: 'E01', hint: 'clear' },
          { id: 'E02', hint: 'tests' },
        ],
      },
      {
        dimension: 'H2.2', title: 'Cross-ref card must be dropped', body: 'Bad.',
        evidence: [
          { id: 'E01', hint: 'tests' }, // E01 paired with E02's hint!
          { id: 'E01', hint: 'cl' },
          { source: 'dsh', sessionId: 's1', seq: 98, quote: 'PRIVATE_CONTEXT' },
        ],
      },
    ],
    ai_side: { mirrors: [], note_to_ai: '', notesBySource: {} },
    society: [], self: [], advice: { H: [], A: [], S: [], I: [] }, question: 'Next?', chapterQuestions: {}, experiments: [], limitations: [],
  }), stage1, { isolateSelfObservation: true, sources: ['dsh', 'codex'] });

  assert.equal(joint.mirrors.length, 1);
  assert.equal(joint.mirrors[0].title, 'Valid short ref card');
  assert.deepEqual(joint.mirrors[0].sources, ['dsh', 'codex']);
  assert.equal(joint.mirrors[0].evidence[0].quote, 'Please write a clear specification first');
  assert.equal('id' in joint.mirrors[0].evidence[0], false);
});

test('readNovaDeskConfig merges signed-in plugin-providers.json entries with providers.json safely', async () => {
  const { readNovaDeskConfig } = await import('../lib/runtime.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-novadesk-cfg-'));
  try {
    await fs.writeFile(path.join(dir, 'providers.json'), JSON.stringify({
      providers: [
        { id: 'deepseek', name: 'DeepSeek', models: [] },
        { id: 'disabled-api', name: 'Disabled', off: true, models: ['m1'] },
      ],
    }));
    await fs.writeFile(path.join(dir, 'plugin-providers.json'), JSON.stringify([
      { id: 'deepseek', name: 'DeepSeek Plugin', signedIn: true, models: [{ id: 'deepseek-chat' }] },
      { id: 'trae-cn', name: 'Trae CN', signedIn: true, models: [{ id: 'Doubao-Seed-2.1-Turbo' }, { id: 'sk-secret123456789012' }] },
      { id: 'unsigned-prov', name: 'Unsigned', signedIn: false, models: [{ id: 'm2' }] },
      { id: 'off-plugin', name: 'Off Plugin', signedIn: true, off: true, models: [{ id: 'm3' }] },
    ]));
    const cfg = readNovaDeskConfig(dir);
    assert.deepEqual(cfg.providers, [
      { id: 'deepseek', name: 'DeepSeek', models: ['deepseek-chat'] },
      { id: 'trae-cn', name: 'Trae CN', models: ['Doubao-Seed-2.1-Turbo'] },
    ]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
