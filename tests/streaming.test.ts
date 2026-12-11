import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { z } from 'zod';
import { readAnswerDraft } from '../server/answer-draft.ts';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { createApp, fetch } from './authenticated-app.ts';
import { streamLearning } from '../src/api.ts';
import type { LearningEvent, Mode, RunOptions, SessionDetail } from '../shared/types.ts';

test('JSON增量解析：跨块转义、Unicode和结构化文本，拒绝私有字段及伪造字段路径', () => {
  const text = JSON.stringify({ kind: 'answer', title: '中文🌱', insufficient: false,
    blocks: [{ heading: '概念', text: '换行\n引用“原文”与 \\ 路径', citations: [{ sourceId: 'secret-source', quote: 'PRIVATE_CITATION' }] }],
    answer: 'PRIVATE_ANSWER', rubric: ['PRIVATE_RUBRIC'], nested: { text: 'PRIVATE_NESTED' },
    'blocks.1.text': 'PRIVATE_PATH', blocksFake: [{ text: 'PRIVATE_FAKE' }], notice: '说明' });
  let previous = '';
  for (let i = 1; i <= text.length; i++) {
    const draft = readAnswerDraft(text.slice(0, i));
    const publicText = JSON.stringify(draft);
    assert.ok(!publicText?.includes('PRIVATE_'));
    if (draft?.blocks[0]) {
      assert.ok(draft.blocks[0].text.startsWith(previous));
      previous = draft.blocks[0].text;
    }
  }
  assert.deepEqual(readAnswerDraft(text), { title: '中文🌱', blocks: [{ heading: '概念', text: '换行\n引用“原文”与 \\ 路径' }], notice: '说明', checkQuestion: undefined });
  assert.equal(readAnswerDraft('{"kind":"quiz","title":"private","questions":[{"answer":"secret"}]}'), undefined);
  assert.equal(readAnswerDraft('{"kind":"feedback","blocks":[{"text":"secret"}]}'), undefined);
  assert.deepEqual(readAnswerDraft('{"kind":"answer","blocks":{"0":{"text":"PRIVATE_OBJECT"}}}')!.blocks, []);
});

test('流式客户端按任意UTF-8字节边界读取事件；中断不被当作成功', async () => {
  const originalFetch = globalThis.fetch;
  const event: LearningEvent = { type: 'draft', answer: { title: '中文🌱', blocks: [{ heading: '标题', text: '氨基酸' }] } };
  const completed: LearningEvent = { type: 'complete', detail: { session: { id: 'test' }, messages: [], quizzes: [] } as unknown as SessionDetail };
  const bytes = new TextEncoder().encode(`: heartbeat\n\ndata: ${JSON.stringify(event)}\n\ndata: ${JSON.stringify(completed)}\n\n`);
  globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i++) controller.enqueue(bytes.slice(i, i + 1));
    controller.close();
  } }));
  try {
    const events: LearningEvent[] = [];
    const result = await streamLearning('/fake', {}, e => events.push(e));
    assert.equal(result.detail.session.id, 'test'); assert.deepEqual(events, [event, completed]);
    globalThis.fetch = async () => new Response('data: {"type":"verifying"}\n\n');
    await assert.rejects(streamLearning('/fake', {}, () => {}), /连接已中断/);
  } finally { globalThis.fetch = originalFetch; }
});

test('HTTP事件在生成完成前送达，最终数据落库；校验失败撤回且不泄露错误详情', async () => {
  const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
  let release = () => {};
  let observedAbort = false;
  class GatedAgent extends CourseAgent {
    override async run<T>(_mode: Mode, _id: string, task: string, schema: z.ZodType<T>, _kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
      options.onProgress?.({ type: 'step', step: { id: 'skill', kind: 'skill', name: '课程答疑', status: 'running', startedAt: Date.now() } });
      options.onProgress?.({ type: 'draft', answer: { title: '实时草稿', blocks: [{ heading: '草稿', text: '先于最终校验到达' }] } });
      await new Promise<void>(resolve => {
        release = resolve;
        options.signal?.addEventListener('abort', () => { observedAbort = true; resolve(); }, { once: true });
      });
      if (options.signal?.aborted) throw new Error('PRIVATE_ABORT');
      if (task.includes('失败')) { options.onProgress?.({ type: 'reset', reason: 'repairing' }); throw new Error('PRIVATE_SENTINEL'); }
      return { output: schema.parse({ kind: 'answer', title: '已核对', insufficient: true, blocks: [], notice: '教材依据不足' }), sources: [], trace: { skill: 'course-qa', tools: [], evidenceIds: [], durationMs: 1 } };
    }
  }
  const { app } = createApp(store, library, new GatedAgent(library, store));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function start(message: string) {
    const id = store.createSession('蛋白质').id;
    const response = await fetch(`${base}/api/sessions/${id}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify({ message }) });
    assert.match(response.headers.get('Content-Type')!, /text\/event-stream/);
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.ok(first.includes('实时草稿')); assert.ok(!first.includes('"type":"complete"'));
    return { reader, id, first };
  }
  async function finish(reader: ReadableStreamDefaultReader<Uint8Array>) {
    let text = '';
    while (true) { const next = await reader.read(); if (next.done) return text; text += new TextDecoder().decode(next.value); }
  }
  try {
    const success = await start('解释概念'); release();
    const completed = await finish(success.reader); assert.ok(completed.includes('"type":"complete"'));
    assert.equal(store.messages(success.id).at(-1)?.answer?.title, '已核对');
    const failed = await start('校验失败'); release();
    const failure = await finish(failed.reader);
    assert.ok(failure.includes('"type":"reset"')); assert.ok(failure.includes('"type":"error"'));
    assert.ok(!failure.includes('PRIVATE_SENTINEL')); assert.ok(!failure.includes('"type":"complete"'));
    assert.equal(store.messages(failed.id).at(-1)?.error, true);
    const abort = await start('中断'); await abort.reader.cancel();
    for (let i = 0; i < 20 && !observedAbort; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(observedAbort, true, '断线应停止后端Agent');
  } finally { release(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
});
