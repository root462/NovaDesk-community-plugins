import fs from 'node:fs/promises';
import path from 'node:path';

export async function fixtures(root, source = 'dsh', now = Date.now()) {
  for (let n = 1; n <= 2; n++) {
    const dir = path.join(root, source === 'dsh' ? `project/session-${n}` : 'sessions/2026/11/12');
    await fs.mkdir(dir, { recursive: true });
    const id = `${source}-fixture-${n}`;
    const u = `请先核对 ${source.toUpperCase()}_MARKER_${n} 的出处，再给我解释。`;
    const a = `我会先核对 ${source.toUpperCase()}_MARKER_${n} 的出处，再区分事实和推测。`;
    const rows = source === 'dsh'
      ? [
          { type: 'session', version: 4, id, createdAt: now - 60000, cwd: '/tmp/fictitious-work', delegationDepth: 0, isSeeded: false },
          { type: 'user/message', seq: 1, time: now - 50000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: u }] } },
          { type: 'assistant/message', seq: 2, time: now - 49000, data: { message: { content: [{ type: 'text', text: a }] } } },
        ]
      : [
          { type: 'session_meta', timestamp: new Date(now - 60000).toISOString(), payload: { id, cwd: '/tmp/fictitious-work' } },
          { type: 'response_item', timestamp: new Date(now - 50000).toISOString(), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: u }] } },
          { type: 'response_item', timestamp: new Date(now - 49000).toISOString(), payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: a }] } },
        ];
    await fs.writeFile(
      path.join(dir, source === 'dsh' ? 'session.v4.jsonl' : `rollout-${n}.jsonl`),
      rows.map(r => JSON.stringify(r)).join('\n') + '\n'
    );
  }
  return { since: now - 120000, until: now };
}

export function rawResult(scope) {
  const list = scope.list();
  const firstId = list.sessions[0].id;
  const s = scope.read({ sessionId: firstId });
  const userMsg = s.items.find(i => i.who === 'user');
  const aiMsg = s.items.find(i => i.who === 'assistant');
  return {
    title: '先核对，再解释',
    prelude: '你在记录里习惯先追问依据，再接受结论。',
    scope: '虚构验证材料',
    mirrors: [{
      dimension: 'H2.2',
      title: '动手前先要求核对出处',
      body: '你在开启解释前会先把核对边界立起来，要求把事实和推测分开。这个动作在关键任务里让你少走很多返工弯路。但日常轻问答时偶尔会放慢节奏。',
      mechanism: '这是一种前置校验策略，能明显压低后续的终审损耗（也就是事后逐行返工检查的精力成本）。',
      glossary: [{ term: '终审损耗', definition: '事后逐行核对 AI 产出真伪所耗费的心力成本。' }],
      judgment: '你明确把核对前置为硬要求。',
      counterHypothesis: '也可能只是这一类任务恰好需要引用出处。',
      evidence: [{ sessionId: s.sessionId, seq: userMsg.seq, quote: userMsg.text }],
      ask: '日常小问题需要同样高的核对门槛吗？',
    }],
    ai_side: {
      mirrors: [{
        dimension: 'A2.2',
        title: '被提醒后能区分事实与推测',
        body: '当你主动要求先核对来源时，AI 会按要求先交代依据边界，而不是直接下结论。不过它仍需要你的前置提醒才会触发这个模式。',
        mechanism: '这体现了对条件化约束的响应度，属于提示词对齐而非自发诚实校准。',
        glossary: [{ term: '诚实校准', definition: 'AI 主动把语气把握和真实证据匹配起来。' }],
        judgment: 'AI 的谨慎边界目前主要靠你触发。',
        counterHypothesis: '也可能任务本身较短，尚未出现高置信冲突。',
        evidence: [{ sessionId: s.sessionId, seq: aiMsg.seq, quote: aiMsg.text }],
      }],
      note_to_ai: '回答事实类问题前，先列出可核对出处，再给结论。',
    },
    society: [],
    self: [{
      dimension: 'I5.1',
      title: '你在意信息是否站得住',
      body: '你亲手写下的请求里反复把“先核对”放在第一步，显示你对证据可靠性的看重。',
      mechanism: '这是对可控性与确定感的偏重。',
      glossary: [],
      judgment: '你倾向在可控前提下推进。',
      counterHypothesis: '也可能只是当前测试样本聚焦核对主题。',
      evidence: [{ sessionId: s.sessionId, seq: userMsg.seq, quote: userMsg.text }],
    }],
    advice: {
      H: [{ title: '区分核对档位', body: '日常闲聊可放宽，对外交付继续保持先核对。' }],
      A: [{ title: '固化前置指令', body: '把“区分事实与推测”放进全局提示。' }],
      S: [],
      I: [{ title: '留意精力分配', body: '保持确定感很好，AI 判断并不准确，请以医生的诊断为准。' }],
    },
    tooling: { human: null, ai: null, society: null },
    question: '下一周，哪些日常提问你愿意直接放手而不先要出处？',
    experiments: [{ try: '没有意图时此项必须被移除', why: 'test', check: 'test' }],
    coda: '',
    limitations: [],
  };
}
