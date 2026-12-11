import test from 'node:test';
import assert from 'node:assert/strict';
import type { Message, PublicQuestion, PublicQuiz } from '../shared/types.ts';
import { recordOverview } from '../server/record-summary.ts';
import { LearningStore } from '../server/store.ts';
import { Accounts } from '../server/accounts.ts';
import { groupRecords, matchesPractice } from '../src/learning-records-model.ts';

function message(patch: Partial<Message>): Message {
  return { id: 'm', role: 'assistant', mode: 'course-qa', text: '可见正文', createdAt: '2026-10-29T02:00:00Z', ...patch };
}
function quiz(questions: Partial<PublicQuestion>[]): PublicQuiz {
  return { id: 'quiz', title: '小测', createdAt: '2026-10-29T02:00:00Z', questions: questions.map((q, i) => ({ id: String(i), position: i, type: 'short', topic: '蛋白质', prompt: '公开题干', status: 'unanswered', ...q })) };
}
test('摘要使用有效公开回复与真实学习方式，不带出答案、执行信息或错误文本', () => {
  const overview = recordOverview([message({ role: 'user', mode: 'step-by-step', text: '请分步解释' }), message({
    mode: 'key-points', text: '简述', answer: { kind: 'answer', title: '标题', insufficient: false, stepAction: 'start', checkQuestion: '检查理解', blocks: [{ heading: '## 核心概念', text: '**蛋白质**由[氨基酸](https://example.com)组成。', citations: [{ sourceId: 'PRIVATE_CITATION', quote: 'PRIVATE_QUOTE' }] }] },
    trace: { skill: 'key-points', tools: ['PRIVATE_TOOL'], evidenceIds: [], durationMs: 1 },
  }), message({ error: true, text: 'PRIVATE_ERROR' })], [quiz([{ expectedAnswer: 'PRIVATE_ANSWER', explanation: 'PRIVATE_EXPLANATION' }])]);
  assert.equal(overview.preview, '核心概念 蛋白质由氨基酸组成。');
  assert.deepEqual(overview.modes, ['step-by-step', 'key-points', 'self-test']);
  assert.equal(overview.messageCount, 3);
  assert.doesNotMatch(JSON.stringify(overview), /PRIVATE/);
  const long = recordOverview([message({ text: '学'.repeat(200) })], []);
  assert.equal(Array.from(long.preview).length, 161);
});
test('作答、未答、评分中、失败、有效评分和待确认独立统计', () => {
  const overview = recordOverview([], [quiz([
    {}, { status: 'grading', submittedAnswer: 'a' }, { status: 'pending', submittedAnswer: 'b' }, { status: 'failed', submittedAnswer: 'c' },
    { status: 'graded', submittedAnswer: 'd', feedback: { kind: 'feedback', verdict: 'correct', score: 1, blocks: [], possibleCause: '', followUp: '', nextPractice: '' } },
    { status: 'graded', submittedAnswer: 'e', feedback: { kind: 'feedback', verdict: 'uncertain', score: 0, blocks: [], possibleCause: '', followUp: '', nextPractice: '' } },
  ])]);
  assert.deepEqual(overview.practice, { total: 6, answered: 5, unanswered: 1, grading: 1, pending: 1, failed: 1, graded: 1, uncertain: 1 });
  const session = { id: 's', title: '记录', topic: '蛋白质', mode: 'error-diagnosis' as const, step: 0, moduleId: 'food-nutrients', createdAt: '2026-10-28T01:00:00Z', updatedAt: '2026-10-28T01:00:00Z', overview, unfinished: 4 };
  assert.ok(matchesPractice(session, 'unanswered')); assert.ok(matchesPractice(session, 'unfinished')); assert.ok(matchesPractice(session, 'uncertain'));
  assert.equal(matchesPractice(session, 'completed'), false);
  const empty = { ...session, overview: recordOverview([], []), unfinished: 0 };
  assert.deepEqual(empty.overview.modes, []);
  assert.ok(matchesPractice(empty, 'none')); assert.equal(matchesPractice(empty, 'completed'), false);
});
test('记录概览按账号读取，保留基础记录及重命名时间语义', async () => {
  const store = new LearningStore(':memory:');
  try {
    const accounts = new Accounts(store.db), first = await accounts.initializeAdmin({ username: 'summary_one', password: 'summary-one-29', displayName: '甲' }), second = await accounts.register({ username: 'summary_two', password: 'summary-two-29', displayName: '乙' });
    const one = store.runAsUser(first.id, () => { const s = store.createSession('甲'); store.addMessage(s.id, { role: 'user', mode: 'course-qa', text: '甲的私有记录' }); return s; });
    store.runAsUser(second.id, () => { const s = store.createSession('乙'); store.addMessage(s.id, { role: 'user', mode: 'key-points', text: '乙的私有记录' }); });
    store.runAsUser(first.id, () => {
      const records = store.recordSessions(); assert.equal(records.length, 1); assert.equal(records[0].id, one.id);
      assert.equal(records[0].overview?.preview, '甲的私有记录'); assert.doesNotMatch(JSON.stringify(records), /乙/);
      assert.equal(store.renameSession(one.id, '甲的新名称').updatedAt, records[0].updatedAt);
      assert.equal(store.recordSessions()[0].overview?.preview, '甲的私有记录');
    });
  } finally { store.close(); }
});
test('日期分组保留跨年信息并按输入顺序分组', () => {
  const base = { id: 'a', title: '记录', topic: '蛋白质', mode: 'course-qa' as const, step: 0, moduleId: 'food-nutrients', createdAt: '2025-12-31T04:00:00Z', updatedAt: '2025-12-31T04:00:00Z' };
  const groups = groupRecords([{ ...base, updatedAt: '2026-10-29T04:00:00Z' }, base], new Date('2026-10-29T04:00:00Z'));
  assert.equal(groups[0].label, '今天'); assert.match(groups[1].label, /2025/);
});
