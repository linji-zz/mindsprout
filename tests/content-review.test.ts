import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ContentReviewService } from '../server/content-review.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import type { VisualReviewer } from '../server/visual-review-agent.ts';
import { pageExtractionSchema, type PageExtraction } from '../shared/content-review.ts';
import { LearningStore } from '../server/store.ts';
import { searchBook, workbench } from '../server/workbench.ts';

function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'pi-content-review-'));
  const base = new EvidenceLibrary().forModule('food-nutrients');
  const index = structuredClone(base.index);
  index.metadata.module = { ...index.metadata.module, pdfPages: [29, 29], sections: ['碳水化合物'] };
  index.metadata.modules = [index.metadata.module]; index.metadata.pages = index.metadata.pages.filter(p => p.pdfPage === 29);
  index.chunks = index.chunks.filter(c => c.pdfPage === 29 && !c.reviewVersionId).map(({ retired: _r, ...c }) => c);
  mkdirSync(path.join(dir, 'pages')); copyFileSync(path.join(base.courseDir, 'pages/29.png'), path.join(dir, 'pages/29.png'));
  writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
  return { dir, library: new EvidenceLibrary(undefined, dir) };
}
function extraction(sourceId: string, title = '表格复核示例'): PageExtraction {
  return pageExtractionSchema.parse({ summary: '原页表格已盘点', objects: [{ kind: 'table', title, section: '碳水化合物', bbox: [.1, .4, .9, .6],
    transcription: '分类 | 组成\n单糖 | 葡萄糖、果糖', headers: ['分类', '组成'], rows: [['单糖', '葡萄糖、果糖']],
    complete: true, issue: '', sourceIds: [sourceId] }] });
}
const verify: VisualReviewer['verify'] = async (_input, e) => ({ coverageComplete: true, coverageIssue: '', objects: e.objects.map((_, index) => ({ index, matchesOriginal: true, structureCorrect: true, numbersUnitsCorrect: true, issue: '' })) });
async function settled(service: ContentReviewService) {
  for (let i = 0; i < 500; i++) { if (!service.overview().running) return; await new Promise(r => setTimeout(r, 5)); }
  assert.fail('复核任务未完成');
}
test('原页复核：结构化发布、纠正后独立核验、归档引用及重启恢复', async () => {
  const { dir, library } = fixture(); const original = library.index.chunks.find(c => !c.usable)!;
  let extracts = 0;
  const reviewer: VisualReviewer = { extract: async () => extraction(original.id, `表格第${++extracts}版`), verify };
  const service = new ContentReviewService(library, reviewer, 1); service.start(); await settled(service);
  const first = service.page(29).version!; assert.equal(service.overview().verified, 1);
  assert.equal(first.objects[0].status, 'verified');
  const firstSource = first.objects[0].sourceId!;
  assert.ok(library.search('葡萄糖').some(c => c.id === firstSource));
  service.start({ pdfPages: [29], correction: '请重新核对第一行', force: true }); await settled(service);
  const second = service.page(29).version!; assert.equal(second.previousVersionId, first.id); assert.equal(extracts, 2);
  assert.equal(library.read(firstSource).reviewVersionId, first.id);
  assert.throws(() => library.read(firstSource, true));
  assert.ok(!library.search('葡萄糖').some(c => c.id === firstSource));
  const restored = new EvidenceLibrary(undefined, dir);
  assert.equal(restored.read(firstSource).text, library.read(firstSource).text);
  assert.ok(restored.search('葡萄糖').some(c => c.id === second.objects[0].sourceId));
  assert.equal(new ContentReviewService(restored, reviewer).page(29).version?.id, second.id);
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'content-reviews/state.json'), 'utf8')).pages[0].status, 'completed');
});
test('独立核验失败的对象隔离；跨页来源拒绝，模型失败保留上一版', async () => {
  const { library } = fixture(); const source = library.index.chunks[0];
  let fail = false;
  const reviewer: VisualReviewer = { extract: async () => extraction(source.id), verify: async (input, e) => {
    if (fail) throw new Error('private provider response');
    const v = await verify(input, e); v.objects[0].numbersUnitsCorrect = false; v.objects[0].issue = '原页单位未读清'; return v;
  } };
  const service = new ContentReviewService(library, reviewer); service.start(); await settled(service);
  const version = service.page(29).version!;
  assert.equal(version.objects[0].status, 'unresolved'); assert.equal(service.overview().verified, 0);
  assert.equal(library.index.chunks.filter(c => c.reviewVersionId).length, 0);
  fail = true; service.start({ pdfPages: [29], force: true }); await settled(service);
  assert.equal(service.page(29).version?.id, version.id); assert.equal(service.page(29).page.status, 'failed');
  assert.ok(!service.page(29).page.error?.includes('private'));
  const invalid = new ContentReviewService(fixture().library, { extract: async () => extraction('other-page-source'), verify });
  invalid.start(); await settled(invalid); assert.equal(invalid.page(29).page.status, 'failed');
});
test('全书搜索与实际学习覆盖：浏览不算学习，保留章／节归属，不暴露答案', () => {
  const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
  try {
    const module = library.modules.find(m => m.id === 'chapter-03')!, section = module.sections[0];
    store.visit(module.id, section, section); store.visit(module.id, section, section);
    const session = store.createSession(section, 'course-qa', module.id, section);
    let chapter = workbench(library, store).chapters.find(c => c.module.id === module.id)!;
    assert.equal(chapter.viewed, 1); assert.equal(chapter.activities, 0); assert.equal(chapter.answered, 0);
    store.addMessage(session.id, { role: 'assistant', mode: 'course-qa', text: '成功学习内容', answer: { kind: 'answer', title: '本节', insufficient: false, blocks: [] } });
    chapter = workbench(library, store).chapters.find(c => c.module.id === module.id)!;
    assert.equal(chapter.activities, 1); assert.equal(chapter.sections[0].activities, 1);
    assert.ok(searchBook(library, '延续营养管理').some(h => h.moduleId === 'chapter-23'));
    assert.ok(!JSON.stringify(workbench(library, store)).includes('expectedAnswer'));
    assert.equal(store.getSession(session.id).section, section);
  } finally { store.close(); }
});
test('复核任务互斥、暂停后续页面并保留进度，继续时复用已完成页面', async () => {
  const { dir, library } = fixture();
  library.metadata.pages.push({ ...library.metadata.pages[0], pdfPage: 30, printedPage: '10' });
  library.metadata.module.pdfPages[1] = 30; library.metadata.modules![0].pdfPages[1] = 30;
  library.index.chunks.push({ ...library.index.chunks[0], id: 'fixture-page30', pdfPage: 30, printedPage: '10' });
  copyFileSync(path.join(dir, 'pages/29.png'), path.join(dir, 'pages/30.png'));
  let release!: () => void, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const reviewer: VisualReviewer = { extract: async input => { calls++; await gate; return extraction(input.chunks[0].id); }, verify };
  const service = new ContentReviewService(library, reviewer, 1); service.start();
  assert.equal(service.overview().running, 2);
  const duplicate = new ContentReviewService(library, reviewer, 1);
  assert.throws(() => duplicate.start(), /另一个进程/);
  service.pause(); assert.equal(service.page(30).page.status, 'pending');
  release(); await settled(service); assert.equal(service.overview().completed, 1); assert.equal(calls, 1);
  service.start(); await settled(service); assert.equal(service.overview().completed, 2); assert.equal(calls, 2);
});
