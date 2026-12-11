import type { LearningSession, Mode } from '../shared/types';

export type PracticeFilter = 'all' | 'unfinished' | 'unanswered' | 'completed' | 'uncertain' | 'none';
export function sessionModes(session: LearningSession): Mode[] { return session.overview?.modes || [session.mode]; }
export function matchesPractice(session: LearningSession, filter: PracticeFilter) {
  const practice = session.overview?.practice;
  if (filter === 'all') return true;
  if (filter === 'unfinished') return (session.unfinished || 0) > 0;
  if (!practice) return false;
  if (filter === 'unanswered') return practice.unanswered > 0;
  if (filter === 'completed') return practice.total > 0 && practice.graded === practice.total;
  if (filter === 'uncertain') return practice.uncertain > 0;
  return practice.total === 0;
}
export function recordDate(time: string) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function groupRecords(sessions: LearningSession[], today = new Date()) {
  const now = recordDate(today.toISOString()), yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  const previous = recordDate(yesterday.toISOString());
  const groups = new Map<string, LearningSession[]>();
  for (const session of sessions) { const date = recordDate(session.updatedAt); groups.set(date, [...(groups.get(date) || []), session]); }
  return [...groups].map(([date, records]) => ({ date, records,
    label: date === now ? '今天' : date === previous ? '昨天' : new Date(date + 'T12:00:00').toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }) }));
}
