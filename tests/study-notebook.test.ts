import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudyResource } from '../shared/study.ts';
import { canReadSource, filterNotebook, resourceExcerpt, sourceState } from '../src/study-notebook-model.ts';

function resource(id: string, patch: Partial<StudyResource> = {}): StudyResource {
  return { id, kind: 'note', title: id, body: '', tags: [], target: { kind: 'none' }, color: 'yellow', createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...patch };
}
const defaults = { query: '', moduleId: '', tag: '', source: 'all' as const, sort: 'updated' as const };
test('全文查询与章节、标签、来源同时生效，包含回复和题目的章节资料', () => {
  const matched = resource('a', { title: '蛋白质', body: 'ＡＢＣ Markdown', tags: ['重点'], target: { kind: 'message', sessionId: 's' }, sourceInfo: { moduleId: 'food', sessionTitle: '复习营养' } });
  const resources = [matched, resource('b', { ...matched, id: 'b', sourceStatus: 'deleted' }), resource('c', { ...matched, id: 'c', tags: [] }), resource('d', { ...matched, id: 'd', sourceInfo: { moduleId: 'other' } })];
  assert.deepEqual(filterNotebook(resources, { ...defaults, query: 'abc', moduleId: 'food', tag: '重点', source: 'available' }).map(r => r.id), ['a']);
  assert.deepEqual(filterNotebook([matched], { ...defaults, query: '复习营养' }).map(r => r.id), ['a']);
  assert.equal(filterNotebook([matched], { ...defaults, query: '不存在' }).length, 0);
});
test('默认更新排序、创建排序和标题排序独立，筛选不修改原数组', () => {
  const resources = [resource('乙', { updatedAt: '2026-10-03T00:00:00Z' }), resource('甲', { createdAt: '2026-10-02T00:00:00Z' })];
  assert.deepEqual(filterNotebook(resources, defaults).map(r => r.id), ['乙', '甲']);
  assert.deepEqual(filterNotebook(resources, { ...defaults, sort: 'created' }).map(r => r.id), ['甲', '乙']);
  assert.deepEqual(filterNotebook(resources, { ...defaults, sort: 'title' }).map(r => r.id), ['甲', '乙']);
  assert.deepEqual(resources.map(r => r.id), ['乙', '甲']);
});
test('来源删除或变化保留内容，独立资料与可用来源分开，保存的旧版本可回看', () => {
  const page = resource('page', { target: { kind: 'page', moduleId: 'food', page: 42 }, sourceStatus: 'changed', body: '我的理解' });
  assert.equal(canReadSource(page), false);
  assert.equal(canReadSource({ ...page, target: { ...page.target, versionId: 'old' } }), true);
  assert.equal(canReadSource({ ...page, sourceStatus: 'deleted' }), false);
  assert.equal(canReadSource(resource('独立')), false);
  assert.equal(sourceState(resource('独立')), 'independent');
  assert.equal(filterNotebook([page], { ...defaults, source: 'changed' })[0].body, '我的理解');
});
test('摘要去除常见 Markdown 标记并保留中文与链接文字，长文使用字符安全截断', () => {
  assert.equal(resourceExcerpt('## 我的理解\n\n**蛋白质**与[教材](https://example.com)。'), '我的理解 蛋白质与教材。');
  assert.equal(resourceExcerpt('🙂'.repeat(161)), '🙂'.repeat(160) + '…');
  assert.equal(resourceExcerpt('![图](image.png)'), '');
});
