import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { createApp, fetch } from './authenticated-app.ts';
import type { Mode, PrivateQuestion } from '../shared/types.ts';

const library = new EvidenceLibrary();
const question: PrivateQuestion = { type: 'short', topic: '蛋白质', prompt: '解释基本单位', answer: 'PRIVATE_ANSWER', rubric: [], explanation: 'PRIVATE_EXPLANATION', citations: [] };
async function fixture() {
  const store = new LearningStore(':memory:');
  const { app, service } = createApp(store, library);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function request(url: string, data?: unknown) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.APP_ACCESS_PASSWORD) headers.Authorization = `Basic ${Buffer.from(`${process.env.APP_ACCESS_USERNAME || 'learner'}:${process.env.APP_ACCESS_PASSWORD}`).toString('base64')}`;
    const response = await fetch(base + url, { method: data === undefined ? 'GET' : 'POST', headers, body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, body: await response.json() };
  }
  return { store, service, request, close: async () => { await new Promise<void>(resolve => server.close(() => resolve())); store.close(); } };
}

test('记录搜索匹配标题、问题及回答正文，通配符按字面匹配，不检索私有答案与执行信息', async () => {
  const f = await fixture();
  try {
    const session = f.store.createSession('SEARCH_TITLE');
    f.store.addMessage(session.id, { role: 'user', mode: 'course-qa', text: '问题包含 100%_literal' });
    f.store.addMessage(session.id, { role: 'assistant', mode: 'course-qa', text: '简述', answer: {
      kind: 'answer', title: '回答标题', insufficient: false, stepAction: 'start', checkQuestion: '检查理解',
      blocks: [{ heading: '回答小标题', text: 'SEARCH_BODY_TOKEN', citations: [] }],
    }, trace: { skill: 'course-qa', tools: ['PRIVATE_TRACE_TOKEN'], evidenceIds: [], durationMs: 1 } });
    f.store.createQuiz(session.id, '练习', [question]);
    f.store.createSession('其他记录');
    for (const term of ['search_title', '100%_literal', 'search_body_token', '回答小标题', '检查理解']) {
      const response = await f.request(`/api/sessions/search?q=${encodeURIComponent(term)}`);
      assert.equal(response.status, 200); assert.deepEqual(response.body.ids, [session.id]);
    }
    for (const term of ['PRIVATE_TRACE_TOKEN', 'PRIVATE_ANSWER', 'PRIVATE_EXPLANATION', '_', '%']) {
      const response = await f.request(`/api/sessions/search?q=${encodeURIComponent(term)}`);
      assert.deepEqual(response.body.ids, term === '_' || term === '%' ? [session.id] : []);
    }
  } finally { await f.close(); }
});

test('重命名校验并去除首尾空格，保留时间、排序、课程和学习内容', async () => {
  const f = await fixture();
  try {
    const original = f.store.createSession('蛋白质'), other = f.store.createSession('脂肪');
    const before = f.store.listSessions().map(session => session.id);
    assert.equal((await f.request(`/api/sessions/${original.id}/rename`, { title: '   ' })).status, 400);
    assert.equal((await f.request(`/api/sessions/${original.id}/rename`, { title: '字'.repeat(81) })).status, 400);
    assert.equal((await f.request(`/api/sessions/${randomUUID()}/rename`, { title: '新名称' })).status, 404);
    const renamed = await f.request(`/api/sessions/${original.id}/rename`, { title: '  我的蛋白质笔记  ' });
    assert.equal(renamed.status, 200);
    assert.deepEqual(renamed.body.session, { ...original, title: '我的蛋白质笔记' });
    assert.deepEqual(f.store.listSessions().map(session => session.id), before);
    assert.equal(f.store.getSession(other.id).topic, '脂肪');
  } finally { await f.close(); }
});

test('删除预览与事务删除清理关联数据并更新错题统计，保留其他记录和浏览足迹', async () => {
  const f = await fixture();
  try {
    const target = f.store.createSession('蛋白质'), keep = f.store.createSession('脂肪');
    f.store.visit(target.moduleId, '', target.topic);
    f.store.addMessage(target.id, { role: 'user', mode: 'course-qa', text: '请讲解' });
    const quizId = f.store.createQuiz(target.id, '练习', [question, question]);
    const q = f.store.quizzes(target.id)[0].questions[0];
    f.store.beginAttempt(q.id, '不知道');
    f.store.completeAttempt(q.id, { kind: 'feedback', verdict: 'incorrect', score: 0, blocks: [], possibleCause: '', followUp: '', nextPractice: '' }, [], { skill: 'error-diagnosis', tools: [], evidenceIds: [], durationMs: 0 });
    const preview = await f.request('/api/sessions/deletion-preview', { ids: [target.id] });
    assert.equal(preview.body.messages, 1); assert.equal(preview.body.quizzes, 1); assert.equal(preview.body.questions, 2);
    assert.equal(preview.body.attempts, 1); assert.equal(preview.body.wrong, 1);
    assert.equal((await f.request('/api/sessions/delete', { ids: [target.id, randomUUID()] })).status, 404);
    assert.equal(f.store.getSession(target.id).id, target.id, '整批失败不得删除部分记录');
    const deleted = await f.request('/api/sessions/delete', { ids: [target.id, target.id] });
    assert.deepEqual(deleted.body.deletedIds, [target.id]);
    assert.equal((await f.request(`/api/sessions/${target.id}`)).status, 404);
    assert.equal(f.store.db.prepare('SELECT id FROM quizzes WHERE id=?').get(quizId), undefined);
    assert.equal(f.store.db.prepare('SELECT id FROM attempts WHERE question_id=?').get(q.id), undefined);
    assert.deepEqual(f.store.wrongQuestions(), []); assert.equal(f.store.progress().answered, 0);
    assert.equal(f.store.visits().length, 1); assert.equal(f.store.getSession(keep.id).id, keep.id);
    assert.equal((await f.request('/api/sessions/delete', { ids: [] })).status, 400);
  } finally { await f.close(); }
});

test('生成中的记录禁止批量删除，任务结束后可以删除；数据库内评分状态也受保护', async () => {
  const store = new LearningStore(':memory:');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  class BlockingAgent extends CourseAgent {
    override async run<T>(mode: Mode, _id: string, _task: string, schema: z.ZodType<T>): Promise<AgentResult<T>> {
      await gate;
      return { output: schema.parse({ kind: 'answer', title: '等待教材依据', insufficient: true, notice: '这是隔离的并发测试，不调用模型。', blocks: [] }), sources: [], trace: { skill: mode, tools: [], evidenceIds: [], durationMs: 1 } };
    }
  }
  const { service } = createApp(store, library, new BlockingAgent(library, store));
  const active = store.createSession('蛋白质'), other = store.createSession('脂肪');
  const work = service.chat(active.id, '讲解一下', 'course-qa');
  try {
    assert.deepEqual(service.deletionPreview([active.id]).busyIds, [active.id]);
    assert.throws(() => service.deleteSessions([other.id, active.id]), /正在生成或评分/);
    assert.equal(store.listSessions().length, 2);
    release(); await work;
    const quiz = store.createQuiz(active.id, '练习', [question]);
    const q = store.quizzes(active.id).find(item => item.id === quiz)!.questions[0];
    store.beginAttempt(q.id, '不知道');
    assert.throws(() => service.deleteSessions([other.id, active.id]), /正在评分/);
    assert.equal(store.listSessions().length, 2);
    store.failAttempt(q.id);
    assert.deepEqual(service.deleteSessions([active.id]).deletedIds, [active.id]);
  } finally { release(); await work; store.close(); }
});
