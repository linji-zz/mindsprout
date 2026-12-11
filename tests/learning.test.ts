import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { z } from 'zod';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { createApp, fetch } from './authenticated-app.ts';
import { chooseMode } from '../server/learning.ts';
import type { Feedback, Mode, PrivateQuestion } from '../shared/types.ts';

const library = new EvidenceLibrary().forModule('food-nutrients');
const chunk = library.index.chunks.find(c => c.usable && c.text.includes('组成蛋白质的基本单位是氨基'))!;
const citation = { sourceId: chunk.id, quote: chunk.text.slice(0, 90) };
const questions: PrivateQuestion[] = Array.from({ length: 5 }, (_, i) => ({
  type: i < 3 ? 'single' : 'short', topic: '蛋白质', prompt: `第${i + 1}题：蛋白质的基本组成单位是什么？`,
  ...(i < 3 ? { options: { A: '氨基酸', B: '脂肪酸', C: '单糖', D: '矿物质' } } : {}),
  answer: i < 3 ? 'A' : '氨基酸', rubric: ['指出基本单位为氨基酸'], explanation: '教材指出组成蛋白质的基本单位是氨基酸。', citations: [citation],
}));
const feedback: Feedback = { kind: 'feedback', verdict: 'incorrect', score: 0,
  blocks: [{ heading: '对照教材', text: '教材指出组成蛋白质的基本单位是氨基酸。', citations: [citation] }],
  possibleCause: '本次选择与教材概念不一致，具体原因尚需确认。', followUp: '你选择这个选项时是怎么想的？', nextPractice: '复习基本单位，再做一道同知识点新题。' };

class ScriptedAgent extends CourseAgent {
  fail = false;
  invoked: Mode[] = [];
  override async run<T>(mode: Mode, _sessionId: string, _task: string, schema: z.ZodType<T>, expected: string): Promise<AgentResult<T>> {
    this.invoked.push(mode);
    if (this.fail) throw new Error('PRIVATE_SENTINEL_DO_NOT_EXPOSE');
    const candidate = expected.startsWith('quiz') ? { kind: 'quiz', title: '蛋白质自测', questions }
      : expected === 'feedback' ? feedback
        : { kind: 'answer', title: '认识蛋白质', insufficient: false, stepAction: 'start', checkQuestion: '基本单位是什么？', blocks: feedback.blocks };
    return { output: schema.parse(candidate), sources: library.validate([citation]), trace: { skill: mode, tools: ['search_textbook'], evidenceIds: [chunk.id], durationMs: 1 } };
  }
}

test('18页印刷页码逐页核对；已知疑义与未复核图表不会作为可用证据', () => {
  assert.equal(library.metadata.pages.length, 18);
  assert.ok(library.metadata.pages.every(p => p.footerVerified && Number(p.printedPage) === p.pdfPage - 20));
  const blocked = library.index.chunks.filter(c => !c.usable);
  assert.ok(blocked.some(c => c.quality === 'disputed'));
  assert.ok(blocked.some(c => c.quality === 'unreviewed-table'));
  for (const c of blocked) assert.throws(() => library.read(c.id));
  assert.ok(library.search('叶酸 UL 2000 维生素C', undefined, 10).every(c => c.usable));
});
test('引用拒绝不存在来源、改写摘录、未检索片段；保留双页码', () => {
  const sources = library.validate([citation], new Set([chunk.id]));
  assert.equal(sources[0].pdfPage, 31); assert.equal(sources[0].printedPage, '11');
  assert.throws(() => library.validate([{ ...citation, sourceId: 'made-up' }]));
  assert.throws(() => library.validate([{ ...citation, quote: '这是一段教材从未出现过的虚构摘录' }]));
  assert.throws(() => library.validate([citation], new Set()));
});
test('自然语言进入合适skill；分步回答保持当前讲解', () => {
  assert.equal(chooseMode('出题检验一下'), 'self-test');
  assert.equal(chooseMode('帮我梳理重点'), 'key-points');
  assert.equal(chooseMode('为什么我选错了'), 'error-diagnosis');
  assert.equal(chooseMode('我不懂蛋白质'), 'step-by-step');
  assert.equal(chooseMode('它是由氨基酸组成的', 'step-by-step'), 'step-by-step');
});
test('发现教材公式疑义后，原文隔离与输出检查阻止计算题，仍支持定义讲解', () => {
  assert.ok(library.metadata.issues.some(i => i.id === 'protein-formulas'));
  assert.ok(library.index.chunks.filter(c => c.pdfPage === 32 && c.text.includes('食物氮')).some(c => !c.usable));
  assert.throws(() => library.validateTeachingContent({ blocks: [{ text: '真消化率=（食物氮-粪氮-粪代谢氮）/食物氮' }] }));
  assert.throws(() => library.validateTeachingContent({ questions: [{ prompt: '求蛋白质真消化率', answer: '真消化率=1', explanation: '', rubric: ['计算公式'] }] }));
  assert.throws(() => library.validateTeachingContent({ blocks: [{ text: '表观消化率低于真消化率。' }] }));
  assert.doesNotThrow(() => library.validateTeachingContent({ blocks: [{ text: '蛋白质消化率指食物蛋白质经消化酶水解及吸收的程度。' }] }));
});
test('跨进程重开数据库仍保留步骤、原始作答，未完成评分可恢复', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pi-learn-test-'));
  const file = path.join(dir, 'learning.sqlite');
  let store = new LearningStore(file);
  const session = store.createSession('蛋白质'); store.updateSession(session.id, 'step-by-step', 2);
  const quiz = store.createQuiz(session.id, '自测', questions);
  const q = store.quizzes(session.id).find(q => q.id === quiz)!.questions[0];
  store.beginAttempt(q.id, 'B'); store.close();
  store = new LearningStore(file);
  assert.equal(store.getSession(session.id).step, 2);
  const restored = store.quizzes(session.id)[0].questions[0];
  assert.equal(restored.status, 'failed'); assert.equal(restored.submittedAnswer, 'B');
  assert.equal(restored.expectedAnswer, undefined);
  assert.throws(() => store.beginAttempt(q.id, 'A'));
  assert.equal(store.beginAttempt(q.id, 'B').alreadyGraded, false);
  store.close();
});

test('HTTP学习流程：隐藏答案、顺序作答、失败保存、幂等评分、错题与来源查询', async () => {
  const store = new LearningStore(':memory:');
  const agent = new ScriptedAgent(library, store);
  const { app } = createApp(store, library, agent);
  const server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function request(url: string, body?: unknown) {
    const res = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  }
  try {
    const session = (await request('/api/sessions', { topic: '蛋白质' })).body.session;
    const response = await request(`/api/sessions/${session.id}/messages`, { message: '请出题', mode: 'self-test' });
    assert.equal(response.status, 200);
    const quiz = response.body.detail.quizzes[0]; assert.equal(quiz.questions.length, 5);
    for (const q of quiz.questions) for (const key of ['answer', 'expectedAnswer', 'explanation', 'rubric', 'private_json', 'citations']) assert.equal(key in q, false);
    assert.equal((await request(`/api/questions/${quiz.questions[1].id}/answer`, { answer: 'A' })).status, 409);
    agent.fail = true;
    const failed = await request(`/api/questions/${quiz.questions[0].id}/answer`, { answer: 'B' });
    assert.equal(failed.status, 502); assert.ok(!JSON.stringify(failed).includes('PRIVATE_SENTINEL'));
    let detail = (await request(`/api/sessions/${session.id}`)).body;
    assert.equal(detail.quizzes[0].questions[0].status, 'failed');
    assert.equal(detail.quizzes[0].questions[0].submittedAnswer, 'B');
    assert.equal('expectedAnswer' in detail.quizzes[0].questions[0], false);
    assert.equal((await request(`/api/questions/${quiz.questions[0].id}/answer`, { answer: 'A' })).status, 409);
    agent.fail = false;
    const graded = await request(`/api/questions/${quiz.questions[0].id}/answer`, { answer: 'B' });
    assert.equal(graded.status, 200);
    const item = graded.body.detail.quizzes[0].questions[0];
    assert.equal(item.expectedAnswer, 'A'); assert.equal(item.feedback.verdict, 'incorrect'); assert.equal(item.sources[0].printedPage, '11');
    const runs = agent.invoked.length;
    assert.equal((await request(`/api/questions/${quiz.questions[0].id}/answer`, { answer: 'B' })).status, 200);
    assert.equal(agent.invoked.length, runs, '重复提交不重复调用模型或创建作答');
    detail = graded.body.detail;
    assert.equal(detail.quizzes[0].questions[1].expectedAnswer, undefined);
    const correct = await request(`/api/questions/${quiz.questions[1].id}/answer`, { answer: 'A' });
    assert.equal(correct.body.detail.quizzes[0].questions[1].feedback.verdict, 'correct', '单选判分由既定答案确定');
    assert.equal((await request('/api/wrong-questions')).body.length, 1);
    assert.equal((await request(`/api/evidence/${chunk.id}`)).body.pdfPage, 31);
    assert.equal((await request('/api/evidence/fake')).status, 400);
    const foreign = await fetch(base + '/api/sessions', { method: 'POST', headers: { Origin: 'https://example.org', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(foreign.status, 403);
    const pdf = await fetch(base + '/api/textbook.pdf', { headers: { Range: 'bytes=0-31' } });
    assert.equal(pdf.status, 206); assert.match(await pdf.text(), /^%PDF/);
    assert.ok(agent.invoked.includes('self-test')); assert.ok(agent.invoked.includes('error-diagnosis'));
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); store.close(); }
});
