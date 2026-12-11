import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import type { z } from 'zod';
import { inquirySchema, type Inquiry, type InquiryState, type Mode, type RunOptions } from '../shared/types.ts';
import { speechText } from '../shared/speech.ts';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { LearningService, chooseMode } from '../server/learning.ts';
import { inquiryTurnSchema, nextInquiryState, primaryInquiryQuestion } from '../server/inquiry.ts';
import { createApp, fetch } from './authenticated-app.ts';

const library = new EvidenceLibrary().forModule('food-nutrients');
const chunk = library.index.chunks.find(c => c.usable && c.text.includes('组成蛋白质的基本单位是氨基'))!;
const citation = { sourceId: chunk.id, quote: chunk.text.slice(0, 90) };
const turn = (overrides: Partial<Inquiry> = {}): Inquiry => ({ kind: 'inquiry', goal: '蛋白质的组成',
  stage: 'assess', insufficient: false, acknowledgement: '', question: '你认为蛋白质由什么组成？',
  learnerQuote: '', citations: [citation], ...overrides });
const initial: InquiryState = { goal: '蛋白质的组成', stage: 'probe', pendingQuestion: '你为什么这样判断？',
  turn: 2, completedCount: 0, milestones: {} };

class InquiryAgent extends CourseAgent {
  responses: Inquiry[] = [];
  tasks: string[] = [];
  fail = false;
  override async run<T>(mode: Mode, _id: string, task: string, schema: z.ZodType<T>, _kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
    this.tasks.push(task);
    options.onProgress?.({ type: 'thinking', delta: 'PRIVATE_TARGET_ANSWER', segment: { id: 'private', attempt: 1, startedAt: 0, status: 'running' } });
    options.onProgress?.({ type: 'draft', answer: { title: 'PRIVATE_TARGET_ANSWER', blocks: [] } });
    if (this.fail) throw new Error('PRIVATE_PROVIDER_ERROR');
    const output = schema.parse(this.responses.shift());
    return { output, sources: (output as Inquiry).citations.length ? library.validate([citation]) : [],
      trace: { skill: mode, tools: ['search_textbook'], evidenceIds: [chunk.id], durationMs: 1,
        thinking: { enabled: true, status: 'completed', segments: [{ id: 'private', attempt: 1, startedAt: 0, status: 'completed', text: 'PRIVATE_TARGET_ANSWER' }] } } };
  }
}

test('启思自然语言可进入；普通作答、总结、索要答案保持严格模式，显式选择另行处理', () => {
  for (const request of ['开启启思对话', '用苏格拉底式学习蛋白质', '/skill:socratic', '通过追问引导我'])
    assert.equal(chooseMode(request), 'socratic');
  for (const response of ['不知道', '明白了', '它由氨基酸组成', '请直接讲解答案', '帮我总结重点', '出题', '生成本章知识图谱'])
    assert.equal(chooseMode(response, 'socratic'), 'socratic');
});

test('一个核心问题、真实教材出处；禁止跳阶段、替写原话或首次就完成', () => {
  assert.throws(() => inquirySchema.parse(turn({ question: '是什么？为什么？' })));
  assert.throws(() => inquirySchema.parse(turn({ citations: [] })));
  assert.throws(() => inquiryTurnSchema(undefined, '开始').parse(turn({ stage: 'completed', question: '' })));
  assert.throws(() => inquiryTurnSchema(initial, '它由氨基酸组成').parse(turn({ stage: 'summarize', learnerQuote: '它由氨基酸组成' })));
  assert.throws(() => inquiryTurnSchema(initial, '不知道').parse(turn({ stage: 'transfer', learnerQuote: '蛋白质由氨基酸组成' })));
  assert.throws(() => inquiryTurnSchema(initial, '原因').parse(turn({ goal: '新目标', stage: 'transfer', learnerQuote: '原因' })));
  assert.throws(() => inquiryTurnSchema({ ...initial, stage: 'summarize' }, '总结').parse(turn({ stage: 'completed', learnerQuote: '总结', question: '' })));
  assert.doesNotThrow(() => inquiryTurnSchema(initial, '不知道').parse(turn({ stage: 'probe', question: '你能先描述一个观察到的特点吗？' })));
});

test('模型追加多个追问时，只发布第一个问题，保留原文和引用；缺失问题仍校验失败', () => {
  const result = inquirySchema.parse(primaryInquiryQuestion(turn({ question: '你现在如何理解这个概念？你的依据是什么？' })));
  assert.equal(result.question, '你现在如何理解这个概念？');
  assert.deepEqual(result.citations, [citation]);
  assert.throws(() => inquirySchema.parse(primaryInquiryQuestion(turn({ question: '' }))));
});

test('依次解释原因、回答变式、自行总结后记录完成；下一次探究重新评估且不重复计数', () => {
  let state: InquiryState | undefined = initial;
  for (const [stage, answer] of [['transfer', '原因是组成单位之间的结合方式'], ['summarize', '这个情境也需要比较组成与结构'], ['completed', '我的总结是需要结合组成与结构来理解']] as const) {
    const value = inquiryTurnSchema(state, answer).parse(turn({ stage, learnerQuote: answer, question: stage === 'completed' ? '想继续相关主题吗？' : '你会怎样进一步解释？' }));
    state = nextInquiryState(state, value);
  }
  assert.equal(state?.completedCount, 1);
  assert.equal(state?.milestones.reasoning, '原因是组成单位之间的结合方式');
  assert.equal(state?.milestones.transfer, '这个情境也需要比较组成与结构');
  assert.equal(state?.milestones.summary, '我的总结是需要结合组成与结构来理解');
  const next = inquiryTurnSchema(state, '继续').parse(turn({ goal: '另一个概念' }));
  state = nextInquiryState(state, next);
  assert.equal(state?.stage, 'assess'); assert.equal(state?.completedCount, 1);
  assert.deepEqual(state?.milestones, {});
});

test('依据不足、失败与取消均保留待答问题；刷新、重启和跨模式后恢复阶段', async () => {
  const filename = path.join(mkdtempSync(path.join(tmpdir(), 'socratic-')), 'test.sqlite');
  let store = new LearningStore(filename);
  let id: string;
  try {
    const agent = new InquiryAgent(library, store), service = new LearningService(store, library, agent);
    id = store.createSession('蛋白质', 'socratic').id;
    agent.responses.push(turn());
    const first = await service.chat(id, '开始', 'socratic');
    const saved = first.detail.session.inquiry;
    assert.ok(saved?.pendingQuestion);
    agent.responses.push(turn({ insufficient: true, citations: [], notice: '本章没有足够依据判断这一关系。', question: '你愿意换成本章另一个知识点吗？' }));
    await service.chat(id, '一个缺乏依据的问题', 'auto');
    assert.deepEqual(store.getSession(id).inquiry, saved);
    agent.fail = true;
    await assert.rejects(service.chat(id, '请继续', 'auto'));
    assert.deepEqual(store.getSession(id).inquiry, saved);
    const abort = new AbortController(); abort.abort();
    await assert.rejects(service.chat(id, '继续', 'auto', { signal: abort.signal }));
    assert.deepEqual(store.getSession(id).inquiry, saved);
    store.updateSession(id, 'course-qa');
  } finally { store.close(); }
  store = new LearningStore(filename);
  try {
    assert.equal(store.getSession(id!).mode, 'course-qa');
    assert.equal(store.getSession(id!).inquiry?.stage, 'assess');
    const agent = new InquiryAgent(library, store), service = new LearningService(store, library, agent);
    agent.responses.push(turn({ stage: 'probe', learnerQuote: '由氨基酸组成', question: '你是如何得出这个判断的？' }));
    await service.chat(id!, '由氨基酸组成', 'socratic');
    assert.equal(store.getSession(id!).inquiry?.stage, 'probe');
    assert.ok(agent.tasks[0].includes('pendingQuestion'));
    assert.equal(store.progress(id!).answered, 0);
    assert.equal(store.quizzes(id!).length, 0);
  } finally { store.close(); }
});

test('启思提问同样排除待核查公式；朗读仅包含公开问题、不读引用与思考', () => {
  assert.throws(() => library.validateTeachingContent(turn({ question: '真消化率=吸收氮/食物氮，你怎么看？' })));
  const inquiry = turn();
  const text = speechText({ session: {} as never, quizzes: [], messages: [{ id: 'inquiry', role: 'assistant', mode: 'socratic', text: '', createdAt: '', inquiry }] }, { kind: 'message', id: 'inquiry' });
  assert.ok(text.includes(inquiry.question)); assert.ok(!text.includes(citation.quote));
});

test('HTTP/SSE与历史恢复均隐藏启思思考和草稿；失败也不泄漏；可显式退出到答疑', async () => {
  const store = new LearningStore(':memory:'), agent = new InquiryAgent(library, store);
  const { app, speech } = createApp(store, library, agent);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const post = (url: string, body: unknown, sse = false) => fetch(base + url, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(sse ? { Accept: 'text/event-stream' } : {}) }, body: JSON.stringify(body) });
  try {
    const created = await (await post('/api/sessions', { topic: '蛋白质', mode: 'socratic' })).json();
    const id = created.session.id;
    agent.responses.push(turn());
    const response = await post(`/api/sessions/${id}/messages`, { message: '开始', mode: 'auto', thinking: true }, true);
    assert.equal(response.status, 200);
    const wire = await response.text();
    assert.ok(wire.includes('"kind":"inquiry"')); assert.ok(wire.includes('"withheld":true'));
    assert.ok(!wire.includes('PRIVATE_TARGET_ANSWER')); assert.ok(!wire.includes('"type":"draft"'));
    const detail = await (await fetch(base + `/api/sessions/${id}`)).json();
    assert.equal(detail.session.mode, 'socratic');
    assert.equal(detail.messages.at(-1).answer, undefined);
    assert.equal(detail.messages.at(-1).trace.thinking.segments.length, 0);
    assert.ok(!JSON.stringify(detail).includes('PRIVATE_TARGET_ANSWER'));
    agent.fail = true;
    const failed = await post(`/api/sessions/${id}/messages`, { message: '讲解答案', mode: 'auto', thinking: true }, true);
    assert.ok(!(await failed.text()).includes('PRIVATE_TARGET_ANSWER'));
    const failedDetail = await (await fetch(base + `/api/sessions/${id}`)).json();
    assert.equal(failedDetail.messages.at(-1).mode, 'socratic');
    assert.ok(!JSON.stringify(failedDetail).includes('PRIVATE_TARGET_ANSWER'));
    // Deliberately leave the model unavailable: the saved request mode still proves explicit exit routing.
    await post(`/api/sessions/${id}/messages`, { message: '请直接解释', mode: 'course-qa' });
    assert.equal(store.messages(id).at(-2)?.mode, 'course-qa');
    assert.equal(store.getSession(id).inquiry?.stage, 'assess');
  } finally { speech.close(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
});
