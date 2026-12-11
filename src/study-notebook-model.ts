import type { StudyResource } from '../shared/study';

export const resourceKinds = ['note', 'bookmark', 'annotation'] as const;
export const resourceLabels = { note: '笔记', bookmark: '收藏', annotation: '阅读批注' };
export const sourceLabels = { none: '独立资料', topic: '知识点', page: '教材原页', citation: '教材引用', message: '学习回复', question: '练习题目' };
export type SourceFilter = 'all' | 'available' | 'changed' | 'deleted' | 'independent';
export type NotebookSort = 'updated' | 'created' | 'title';
export function sourceState(resource: StudyResource) { return resource.target.kind === 'none' ? 'independent' : resource.sourceStatus || 'available'; }
export function canReadSource(resource: StudyResource) {
  return resource.target.kind !== 'none' && resource.sourceStatus !== 'deleted' && (resource.sourceStatus !== 'changed' || Boolean(resource.target.versionId));
}
export function resourceExcerpt(body: string) {
  const text = body.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, ' ').replace(/(^|\n)\s*(?:#{1,6}|>|[-*+]\s|\d+\.\s)/g, ' ')
    .replace(/[*_`~|]/g, '').replace(/\s+/g, ' ').trim();
  const characters = Array.from(text);
  return characters.slice(0, 160).join('') + (characters.length > 160 ? '…' : '');
}
export function filterNotebook(resources: StudyResource[], options: { query: string; moduleId: string; tag: string; source: SourceFilter; sort: NotebookSort }) {
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase();
  const query = normalize(options.query.trim());
  return resources.filter(resource => (!options.moduleId || resource.sourceInfo?.moduleId === options.moduleId)
    && (!options.tag || resource.tags.includes(options.tag)) && (options.source === 'all' || sourceState(resource) === options.source)
    && (!query || normalize([resource.title, resource.body, ...resource.tags, resource.sourceInfo?.chapter, resource.sourceInfo?.section, resource.sourceInfo?.topic, resource.sourceInfo?.sessionTitle].filter(Boolean).join('\n')).includes(query)))
    .sort((a, b) => (options.sort === 'title' ? a.title.localeCompare(b.title, 'zh-CN') : (options.sort === 'created' ? b.createdAt.localeCompare(a.createdAt) : b.updatedAt.localeCompare(a.updatedAt))) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
