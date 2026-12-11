import type { StudyAnalysis, TopicAnalysis } from '../shared/study';

export const performanceStates = ['stable', 'practicing', 'weak', 'insufficient'] as const;
export type Performance = typeof performanceStates[number];
export type TopicState = Performance | 'unseen';
export const performanceLabels: Record<TopicState, string> = {
  stable: '近期稳定', practicing: '继续巩固', weak: '需要加强', insufficient: '样本不足', unseen: '尚无学习活动',
};
export function hasActivity(row: TopicAnalysis) {
  return row.learned || row.first.total + row.retest.total + row.uncertain + row.pending > 0 || Boolean(row.lastDate);
}
export function topicState(row: TopicAnalysis): TopicState { return hasActivity(row) ? row.evidence : 'unseen'; }
export function rate(sample: { correct: number; total: number }) {
  return sample.total ? Math.round(sample.correct / sample.total * 100) : undefined;
}
export function sampleTotals(rows: TopicAnalysis[], kind: 'first' | 'retest') {
  return rows.reduce((sum, row) => ({ correct: sum.correct + row[kind].correct, total: sum.total + row[kind].total }), { correct: 0, total: 0 });
}
export function scopeAnalysis(analysis: StudyAnalysis, moduleId: string, section: string) {
  const rows = analysis.topics.filter(row => (!moduleId || row.topic.moduleId === moduleId) && (!section || row.topic.section === section));
  const ids = new Set(rows.map(row => row.topic.id));
  const active = rows.filter(hasActivity);
  const distribution = performanceStates.map(state => ({ state, count: active.filter(row => row.evidence === state).length }));
  const chapters = [...new Map(rows.map(row => [row.topic.moduleId, row.topic.chapter])).entries()].map(([id, name]) => {
    const chapterRows = rows.filter(row => row.topic.moduleId === id), studied = chapterRows.filter(hasActivity);
    return { id, name, total: chapterRows.length, active: studied.length, first: sampleTotals(studied, 'first'), retest: sampleTotals(studied, 'retest'),
      distribution: performanceStates.map(state => ({ state, count: studied.filter(row => row.evidence === state).length })) };
  });
  const trend = analysis.trend.map(day => ({ date: day.date, completed: !moduleId && !section ? day.completed : Object.entries(day.byTopic || {}).reduce((sum, [id, count]) => sum + (ids.has(id) ? count : 0), 0) }));
  return { rows, active, distribution, chapters, trend, first: sampleTotals(active, 'first'), retest: sampleTotals(active, 'retest'),
    learned: rows.filter(row => row.learned).length, uncertain: rows.reduce((sum, row) => sum + row.uncertain, 0),
    practiced: active.filter(row => row.first.total + row.retest.total > 0).length };
}
export function filterAnalysisRows(rows: TopicAnalysis[], options: { range: 'active' | 'all'; state: TopicState | 'all'; query: string; sort: 'priority' | 'recent' | 'chapter' }) {
  const query = options.query.trim().normalize('NFKC').toLocaleLowerCase();
  const priority: Record<TopicState, number> = { weak: 0, practicing: 1, insufficient: 2, stable: 3, unseen: 4 };
  return rows.filter(row => (options.range === 'all' || hasActivity(row)) && (options.state === 'all' || topicState(row) === options.state)
    && (!query || `${row.topic.name} ${row.topic.section} ${row.topic.chapter}`.normalize('NFKC').toLocaleLowerCase().includes(query)))
    .sort((a, b) => {
      if (options.sort === 'chapter') return 0; // Preserve the textbook catalogue's order.
      const recent = (b.lastDate || '').localeCompare(a.lastDate || '');
      if (options.sort === 'recent') return recent;
      return Number(b.uncertain > 0) - Number(a.uncertain > 0) || priority[topicState(a)] - priority[topicState(b)] || recent;
    });
}
