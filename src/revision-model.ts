import type { StudyDashboard, StudyReview, StudyRun, StudyTopic, StudyWrong } from '../shared/study';

export const runLabels = { review: '知识点复习', original: '原题重做', variant: '变式复测', practice: '计划练习' };
export const runStatusLabels = { generating: '生成中', ready: '待继续', waiting: '评分待确认', completed: '已完成', failed: '生成失败' };
export const intervals = [1, 3, 7, 14, 30];
export type ReviewFilter = 'due' | 'all' | 'upcoming' | 'paused';
export type WrongFilter = 'due' | 'all' | 'upcoming' | 'unenrolled' | 'resolved';
const normalized = (value: string) => value.normalize('NFKC').toLocaleLowerCase();
export function inRevisionScope(moduleId: string | undefined, text: string, scope: { moduleId: string; query: string }) {
  return (!scope.moduleId || scope.moduleId === moduleId) && normalized(text).includes(normalized(scope.query.trim()));
}
export function reviewMatches(review: StudyReview, filter: ReviewFilter, today: string) {
  return filter === 'all' || (filter === 'paused' ? review.paused : !review.paused && (filter === 'due' ? review.due <= today : review.due > today));
}
export function wrongMatches(wrong: StudyWrong, filter: WrongFilter, today: string) {
  return filter === 'all' || (filter === 'resolved' ? wrong.resolved : filter === 'unenrolled' ? !wrong.enrolled && !wrong.resolved : wrong.enrolled && !wrong.resolved && (filter === 'due' ? (wrong.due || today) <= today : (wrong.due || today) > today));
}
export function dueRevisionCount(dashboard: Pick<StudyDashboard, 'date' | 'reviews' | 'wrong'>) {
  return dashboard.reviews.filter(review => reviewMatches(review, 'due', dashboard.date)).length
    + dashboard.wrong.filter(wrong => wrongMatches(wrong, 'due', dashboard.date)).length;
}
export function activeRevisionRun(runs: StudyRun[], kind: 'review' | 'variant', id: string) {
  const matches = runs.filter(run => run.kind === kind && (kind === 'review' ? run.topicId === id : run.wrongId === id) && !run.taskId);
  const active = matches.find(run => run.status !== 'completed' && run.status !== 'failed');
  if (active) return active;
  const latest = [...matches].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return latest?.status === 'failed' ? latest : undefined;
}
export function revisionRunTitle(run: StudyRun, topics: StudyTopic[], wrong: StudyWrong[]) {
  return topics.find(topic => topic.id === run.topicId)?.name || wrong.find(item => item.id === run.wrongId)?.topic || run.overview?.title || '来源已变化';
}
export function recentRuns(runs: StudyRun[], today: string) {
  const end = Date.parse(`${today}T00:00:00Z`), start = end - 13 * 86400000;
  return runs.filter(run => run.status === 'completed' && run.completedDate && Date.parse(`${run.completedDate}T00:00:00Z`) >= start && Date.parse(`${run.completedDate}T00:00:00Z`) <= end);
}
export function runActionLabel(run: StudyRun) {
  if (run.status === 'failed') return '重新生成';
  if (run.status === 'waiting') return '重试评分';
  if (run.status === 'generating') return '正在生成';
  if (run.status === 'completed') return '查看复习记录';
  return run.overview?.grading ? '查看评分进度' : run.overview?.failed ? '重试评分' : '继续复习';
}
