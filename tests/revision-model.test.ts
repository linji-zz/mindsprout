import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudyReview, StudyRun, StudyWrong } from '../shared/study.ts';
import { activeRevisionRun, dueRevisionCount, inRevisionScope, recentRuns, reviewMatches, runActionLabel, wrongMatches } from '../src/revision-model.ts';
const today = '2026-10-29';
const review: StudyReview = { id: 'r', topicId: 't', stage: 0, due: today, paused: false };
const wrong: StudyWrong = { id: 'w', sessionId: 's', moduleId: 'food', prompt: '题目', topic: '主题', enrolled: true, resolved: false, streak: 0, due: today };
const run = (id: string, status: StudyRun['status'], date = '2026-10-29'): StudyRun => ({ id, kind: 'review', topicId: 't', sessionId: id, status, createdAt: `${date}T00:00:00Z` });
test('到期与待到期互斥，暂停、未加入、已解决不会冒充今日待办', () => {
  assert.equal(reviewMatches(review, 'due', today), true);
  assert.equal(reviewMatches({ ...review, due: '2026-10-30' }, 'due', today), false);
  assert.equal(reviewMatches({ ...review, paused: true }, 'due', today), false);
  assert.equal(reviewMatches({ ...review, paused: true }, 'paused', today), true);
  assert.equal(wrongMatches(wrong, 'due', today), true);
  assert.equal(wrongMatches({ ...wrong, due: '2026-10-30' }, 'due', today), false);
  assert.equal(wrongMatches({ ...wrong, due: '2026-10-30' }, 'upcoming', today), true);
  assert.equal(wrongMatches({ ...wrong, enrolled: false }, 'due', today), false);
  assert.equal(wrongMatches({ ...wrong, resolved: true }, 'due', today), false);
  assert.equal(wrongMatches({ ...wrong, enrolled: false }, 'unenrolled', today), true);
});
test('导航待复习数合计到期知识点与错题，按学习日换日且排除历史非待办', () => {
  const dashboard = {
    date: today,
    reviews: [review, { ...review, id: 'paused', paused: true }, { ...review, id: 'future', due: '2026-10-30' }],
    wrong: [wrong, { ...wrong, id: 'overdue', due: '2026-10-28' }, { ...wrong, id: 'new', enrolled: false }, { ...wrong, id: 'solved', resolved: true }, { ...wrong, id: 'future', due: '2026-10-30' }],
  };
  assert.equal(dueRevisionCount(dashboard), 3);
  assert.equal(dueRevisionCount({ ...dashboard, date: '2026-10-30' }), 5);
  assert.equal(dueRevisionCount({ date: today, reviews: [], wrong: [] }), 0);
});
test('优先继续同一队列的未完成组，历史失败不会遮蔽新的完成记录', () => {
  const failed = run('failed', 'failed', '2026-10-27'), ready = run('ready', 'ready', '2026-10-28'), complete = run('done', 'completed');
  assert.equal(activeRevisionRun([failed, ready, complete], 'review', 't')?.id, 'ready');
  assert.equal(activeRevisionRun([failed, complete], 'review', 't'), undefined);
  assert.equal(activeRevisionRun([failed], 'review', 't')?.id, 'failed');
  assert.equal(activeRevisionRun([{ ...ready, taskId: 'task' }], 'review', 't'), undefined);
  assert.equal(activeRevisionRun([{ ...ready, kind: 'original', wrongId: 'w' }], 'variant', 'w'), undefined);
});
test('范围筛选支持大小写与全角，14天成果只统计已完成且在日期范围内的组', () => {
  assert.equal(inRevisionScope('food', 'ＡＢＣ 蛋白质', { moduleId: 'food', query: 'abc' }), true);
  assert.equal(inRevisionScope('other', '蛋白质', { moduleId: 'food', query: '蛋白质' }), false);
  const completed = (date: string) => ({ ...run(date, 'completed'), completedDate: date });
  assert.deepEqual(recentRuns([completed('2026-10-15'), completed('2026-10-16'), completed(today), completed('2026-10-30'), run('pending', 'ready')], today).map(r => r.id), ['2026-10-16', today]);
  assert.equal(runActionLabel(run('failure', 'failed')), '重新生成');
  assert.equal(runActionLabel(run('uncertain', 'waiting')), '重试评分');
});
