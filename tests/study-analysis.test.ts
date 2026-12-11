import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudyAnalysis, TopicAnalysis } from '../shared/study.ts';
import { filterAnalysisRows, rate, scopeAnalysis, topicState } from '../src/study-analysis-model.ts';

function topic(id: string, moduleId: string, patch: Partial<TopicAnalysis> = {}): TopicAnalysis {
  return { topic: { id, moduleId, chapter: moduleId, section: '第一节', name: id, page: 25, sha: 'fixture' },
    learned: false, first: { correct: 0, total: 0 }, retest: { correct: 0, total: 0 }, uncertain: 0, pending: 0, evidence: 'insufficient', ...patch };
}
function analysis(topics: TopicAnalysis[]): StudyAnalysis {
  return { topics, unlinked: [], coverage: { learned: 0, total: topics.length }, sourceCount: 0,
    trend: [{ date: '2026-10-28', completed: 4, byTopic: { a: 1, b: 3 } }, { date: '2026-10-29', completed: 0, byTopic: {} }] };
}
test('正确率按总样本加权；空样本不显示为零正确率', () => {
  const data = scopeAnalysis(analysis([topic('a', 'one', { first: { correct: 1, total: 1 } }), topic('b', 'two', { first: { correct: 1, total: 9 } })]), '', '');
  assert.deepEqual(data.first, { correct: 2, total: 10 });
  assert.equal(rate(data.first), 20);
  assert.equal(rate({ correct: 0, total: 0 }), undefined);
});
test('章节与小节同时约束图表、明细、覆盖及逐日完成趋势，保留零值日期', () => {
  const a = topic('a', 'one', { first: { correct: 1, total: 3 }, evidence: 'weak' });
  const b = topic('b', 'two', { learned: true });
  const c = topic('c', 'one'); c.topic.section = '第二节';
  const scoped = scopeAnalysis(analysis([a, b, c]), 'one', '第一节');
  assert.deepEqual(scoped.rows.map(row => row.topic.id), ['a']);
  assert.deepEqual(scoped.trend.map(day => day.completed), [1, 0]);
  assert.equal(scoped.active.length, 1);
  assert.equal(scoped.distribution.find(item => item.state === 'weak')!.count, 1);
  assert.equal(scoped.chapters.length, 1);
  assert.deepEqual(scopeAnalysis(analysis([a, b, c]), '', '第二节').trend.map(day => day.completed), [0, 0]);
});
test('未活动、已读但样本不足与待确认分别处理；默认明细覆盖所有活跃点且不修改原顺序', () => {
  const unseen = topic('未学', 'one'), read = topic('已读', 'one', { learned: true });
  const uncertain = topic('待确认', 'two', { uncertain: 1 }), weak = topic('薄弱', 'one', { first: { correct: 1, total: 4 }, evidence: 'weak' });
  const rows = [unseen, read, uncertain, weak], data = analysis(rows);
  const scoped = scopeAnalysis(data, '', '');
  assert.equal(scoped.active.length, 3);
  assert.equal(scoped.practiced, 1);
  assert.equal(scoped.distribution.find(item => item.state === 'insufficient')!.count, 2);
  assert.equal(topicState(unseen), 'unseen'); assert.equal(topicState(read), 'insufficient');
  assert.deepEqual(filterAnalysisRows(rows, { range: 'active', state: 'all', query: '', sort: 'priority' }).map(row => row.topic.id), ['待确认', '薄弱', '已读']);
  assert.deepEqual(filterAnalysisRows(rows, { range: 'all', state: 'unseen', query: '', sort: 'chapter' }).map(row => row.topic.id), ['未学']);
  assert.deepEqual(filterAnalysisRows(rows, { range: 'all', state: 'all', query: '  ONE ', sort: 'chapter' }).map(row => row.topic.id), ['未学', '已读', '薄弱']);
  assert.deepEqual(rows.map(row => row.topic.id), ['未学', '已读', '待确认', '薄弱']);
});
