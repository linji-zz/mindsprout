import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { config } from '../server/config.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { createApp, fetch } from './authenticated-app.ts';
import { answerSchema, inquirySchema, type AgentProgress, type Mode, type RunOptions, type Trace } from '../shared/types.ts';

const answer = { kind: 'answer', title: '教材范围', insufficient: true, blocks: [], notice: '当前教材依据不足。' };
function requestUserPrompt(request: Record<string, any>): string {
  const content = request.messages.find((message: { role: string }) => message.role === 'user')?.content;
  return typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.text || '').join('\n') : '';
}
const trace = (mode: Mode): Trace => ({ skill: mode, tools: [], evidenceIds: [], durationMs: 1 });
class ThinkingFixture extends CourseAgent {
  calls: boolean[] = [];
  fail = false;
  hold = false;
  release = () => {};
  override async run<T>(mode: Mode, _id: string, _task: string, schema: z.ZodType<T>, kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
    this.calls.push(options.thinking ?? true);
    if (options.thinking !== false) {
      const segment = { id: randomUUID(), attempt: 1, startedAt: Date.now(), status: 'running' as const };
      options.onProgress?.({ type: 'thinking', segment, delta: mode === 'self-test' ? 'PRIVATE_QUIZ_ANSWER' : '先核对教材原文🌱' });
    }
    if (this.hold) await new Promise<void>(resolve => {
      this.release = resolve;
      options.signal?.addEventListener('abort', () => resolve(), { once: true });
    });
    options.signal?.throwIfAborted();
    if (this.fail) throw new Error('PRIVATE_FAILURE');
    const output = kind.startsWith('quiz') ? { kind: 'quiz', title: '自测', questions: Array.from({ length: 5 }, (_, index) => ({
      type: index < 3 ? 'single' : 'short', topic: '蛋白质', prompt: `第${index + 1}题：请选择或说明蛋白质的基本单位`,
      ...(index < 3 ? { options: { A: '氨基酸', B: '糖', C: '水', D: '脂肪' } } : {}),
      answer: index < 3 ? 'A' : '氨基酸', rubric: ['基本单位'], explanation: '依据教材', citations: [{ sourceId: 'fixture', quote: '组成蛋白质的基本单位是氨基酸' }],
    })) } : kind === 'feedback' ? { kind: 'feedback', verdict: 'correct', score: 1,
      blocks: [{ heading: '解析', text: '依据教材核对', citations: [{ sourceId: 'fixture', quote: '组成蛋白质的基本单位是氨基酸' }] }], possibleCause: '', followUp: '', nextPractice: '' } : answer;
    return { output: schema.parse(output), sources: [], trace: trace(mode) };
  }
}

test('真实运行时将供应商思考转为增量事件；工具循环、格式重试与开关均生效', async () => {
  const requests: Record<string, any>[] = [];
  let call = 0;
  const provider = createServer(async (req, res) => {
    let input = ''; for await (const part of req) input += part;
    requests.push(JSON.parse(input));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const emit = (delta: unknown, finish_reason: string | null = null) => res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: 'fixture', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    emit({ role: 'assistant', reasoning_content: '先查教材' });
    emit({ reasoning_content: '，再核对🌱' });
    const stage = call++ % 3;
    const userPrompt = requestUserPrompt(requests.at(-1)!);
    const inquiry = { kind: 'inquiry', goal: '教材范围', stage: 'assess', insufficient: true, acknowledgement: '',
      question: '你想先选择本章哪个知识点？', learnerQuote: '', citations: [], notice: '当前教材依据不足。' };
    if (stage === 0) {
      emit({ tool_calls: [{ index: 0, id: `tool-${call}`, type: 'function', function: { name: 'search_textbook', arguments: '{"query":"蛋白质","limit":1}' } }] });
      emit({}, 'tool_calls');
    } else { emit({ content: stage === 1 ? 'invalid JSON' : JSON.stringify(userPrompt.includes('<skill name="socratic"') ? inquiry : answer) }); emit({}, 'stop'); }
    res.end('data: [DONE]\n\n');
  });
  provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
  const address = provider.address(); assert.ok(address && typeof address !== 'string');
  const before = { baseUrl: config.baseUrl, modelId: config.modelId, compat: config.compat, thinking: config.thinking };
  const previousKey = process.env.MODEL_API_KEY;
  Object.assign(config, { baseUrl: `http://127.0.0.1:${address.port}/v1`, modelId: 'fixture', compat: 'deepseek', thinking: 'off' });
  process.env.MODEL_API_KEY = 'fixture-key';
  const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
  try {
    const agent = new CourseAgent(library, store), id = store.createSession('蛋白质').id;
    for (const mode of ['course-qa', 'socratic'] as const) for (const enabled of [true, false]) {
      const events: AgentProgress[] = [];
      const options: RunOptions = { thinking: enabled, onProgress: event => events.push(event) };
      const result = mode === 'socratic'
        ? await agent.run(mode, id, '追问蛋白质', inquirySchema, 'inquiry', options)
        : await agent.run(mode, id, '解释蛋白质', answerSchema, 'answer', options);
      const userPrompt = requestUserPrompt(requests.at(-1)!);
      assert.ok(userPrompt.includes(`<skill name="${mode}"`), '供应商实际收到SDK展开的技能正文，不能只收到未识别的命令');
      assert.equal(requests.at(-1)?.thinking?.type, enabled ? 'enabled' : 'disabled');
      assert.equal(result.trace.thinking?.enabled, enabled);
      assert.equal(result.trace.thinking?.status, 'completed');
      if (enabled) {
        assert.equal(result.trace.thinking?.segments.length, 3);
        assert.deepEqual(result.trace.thinking?.segments.map(segment => segment.attempt), [1, 1, 2]);
        assert.ok(result.trace.thinking?.segments.every(segment => segment.text === '先查教材，再核对🌱' && segment.status === 'completed'));
        assert.ok(events.some(event => event.type === 'thinking' && event.delta.includes('🌱')));
      } else assert.equal(events.filter(event => event.type === 'thinking').length, 0);
    }
  } finally {
    store.close(); Object.assign(config, before);
    if (previousKey === undefined) delete process.env.MODEL_API_KEY; else process.env.MODEL_API_KEY = previousKey;
    provider.closeAllConnections(); await new Promise<void>(resolve => provider.close(() => resolve()));
  }
});

test('SSE与历史接口在整组自测评分完成前隐藏出题思考；批改思考正常保存', async () => {
  const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
  const agent = new ThinkingFixture(library, store), { app } = createApp(store, library, agent);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`, id = store.createSession('蛋白质').id;
  const post = (url: string, data: unknown, stream = false) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(stream ? { Accept: 'text/event-stream' } : {}) }, body: JSON.stringify(data) });
  try {
    const response = await post(`/api/sessions/${id}/messages`, { message: '出题', thinking: true }, true);
    const wire = await response.text();
    assert.ok(!wire.includes('PRIVATE_QUIZ_ANSWER')); assert.ok(wire.includes('"withheld":true'));
    const quiz = store.detail(id).quizzes[0];
    for (let index = 0; index < quiz.questions.length; index++) {
      const history = await (await fetch(`${base}/api/sessions/${id}`)).text();
      assert.ok(!history.includes('PRIVATE_QUIZ_ANSWER'));
      const graded = await post(`/api/questions/${quiz.questions[index].id}/answer`, { answer: index < 3 ? 'A' : '氨基酸', thinking: index !== 0 });
      assert.equal(graded.status, 200);
    }
    const final = await (await fetch(`${base}/api/sessions/${id}`)).json();
    assert.match(JSON.stringify(final), /PRIVATE_QUIZ_ANSWER/);
    assert.equal(final.messages.at(-1).trace.thinking.withheld, undefined);
    assert.equal(final.quizzes[0].questions[0].trace.thinking.enabled, false);
    assert.equal(final.quizzes[0].questions[1].trace.thinking.segments[0].text, '先核对教材原文🌱');
    assert.deepEqual(agent.calls, [true, false, true, true, true, true]);
    assert.equal((await post(`/api/sessions/${id}/messages`, { message: '解释', thinking: 'false' })).status, 400);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
});

test('失败、中断及评分重试保留已收到的思考；旧记录兼容', async () => {
  const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
  const agent = new ThinkingFixture(library, store), { service } = createApp(store, library, agent);
  const id = store.createSession('蛋白质').id;
  try {
    store.addMessage(id, { role: 'assistant', mode: 'course-qa', text: '旧记录' });
    assert.equal(store.detail(id).messages[0].trace, undefined);
    agent.fail = true;
    await assert.rejects(service.chat(id, '解释', 'course-qa'));
    assert.equal(store.messages(id).at(-1)?.trace?.thinking?.status, 'failed');
    assert.equal(store.messages(id).at(-1)?.trace?.thinking?.segments[0].text, '先核对教材原文🌱');
    agent.fail = false; agent.hold = true;
    const controller = new AbortController();
    const pending = service.chat(id, '停止', 'course-qa', { signal: controller.signal });
    controller.abort(); agent.release(); await assert.rejects(pending);
    assert.equal(store.messages(id).at(-1)?.trace?.thinking?.status, 'stopped');
    assert.equal(store.messages(id).at(-1)?.trace?.thinking?.segments[0].status, 'stopped');
    agent.hold = false;
    await service.chat(id, '出题', 'self-test');
    const question = store.detail(id).quizzes[0].questions[0];
    agent.fail = true;
    await assert.rejects(service.submit(question.id, 'A'));
    assert.equal(store.detail(id).quizzes[0].questions[0].trace?.thinking?.status, 'failed');
    agent.fail = false;
    await service.submit(question.id, 'A');
    const segments = store.detail(id).quizzes[0].questions[0].trace?.thinking?.segments;
    assert.deepEqual(segments?.map(segment => segment.status), ['failed', 'completed']);
    assert.deepEqual(segments?.map(segment => segment.attempt), [1, 2]);
    // A failed quiz generation has no completed quiz to unlock its private reasoning.
    agent.fail = true;
    await assert.rejects(service.chat(id, '再出题', 'self-test'));
    assert.equal(store.messages(id).at(-1)?.trace?.thinking?.withheld, true);
    assert.equal(store.messages(id).at(-1)?.trace?.thinking?.segments.length, 0);
  } finally { agent.release(); store.close(); }
});
