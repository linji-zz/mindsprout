import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EvidenceLibrary, type CourseIndex } from '../server/evidence.ts';
import { ImportService } from '../server/imports.ts';
import { type ChapterReviewer, type ImportReport, validateImportReport } from '../server/import-agent.ts';
import { LearningStore } from '../server/store.ts';
import { createApp, fetch } from './authenticated-app.ts';

function fixture() {
  const original = new EvidenceLibrary().forModule('food-nutrients');
  const directory = mkdtempSync(path.join(tmpdir(), 'pi-chapter-import-'));
  const index = structuredClone(original.index);
  delete index.metadata.modules;
  writeFileSync(path.join(directory, 'index.json'), JSON.stringify(index));
  const make = (id: string, page: number): CourseIndex => ({
    metadata: { ...structuredClone(index.metadata), module: { id, chapter: id === 'chapter-01' ? '第一章' : '第三章', title: '测试章节', pdfPages: [page, page], sections: ['概念'] },
      pages: [{ pdfPage: page, printedPage: String(page - 20), footerVerified: true }], issues: [] },
    chunks: [0, 1].map(i => ({ id: `${id}-source-${i}`, moduleId: id, chapter: '测试章节', section: '概念', sectionLabel: '概念',
      pdfPage: page, printedPage: String(page - 20), text: i ? '这一段存在明确的排版待核查问题。' : '本章主要介绍临床营养的基本概念与研究范围。',
      bbox: [50, 100 + i * 50, 450, 140 + i * 50], quality: 'text', usable: true })),
  });
  const chapters = [make('chapter-01', 21), make('chapter-03', 47)];
  writeFileSync(path.join(directory, 'catalog.json'), JSON.stringify({ sha256: index.metadata.sha256,
    chapters: chapters.map((c, i) => ({ ...c.metadata.module, order: i + 1, printedPages: [c.metadata.pages[0].printedPage, c.metadata.pages[0].printedPage] })) }));
  const library = new EvidenceLibrary(undefined, directory);
  const extract = async (id: string) => structuredClone(chapters.find(c => c.metadata.module.id === id)!);
  const report = (chapter: CourseIndex): ImportReport => ({ summary: '介绍临床营养的基本概念与研究范围。', sourceIds: [chapter.chunks[0].id],
    topics: [{ section: '概念', names: ['基本概念', '研究范围'], sourceIds: [chapter.chunks[0].id] }],
    issues: [{ sourceIds: [chapter.chunks[1].id], reason: '本片段的排版关系需要进一步核查。' }] });
  const reviewer: ChapterReviewer = { review: async chapter => ({ report: report(chapter), trace: { skill: 'chapter-import', tools: ['read_import_chapter'], durationMs: 2 } }) };
  return { directory, library, chapters, extract, report, reviewer };
}

test('章节导入：先暂存，Agent校验后发布；保留旧来源，疑义隔离，重复请求不重复导入', async () => {
  const f = fixture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const imports = new ImportService(f.library, { review: async chapter => { await gate; return f.reviewer.review(chapter); } }, f.extract);
  const originalId = f.library.index.chunks[0].id;
  const jobs = imports.start(['chapter-01', 'chapter-01']);
  assert.equal(jobs.length, 1);
  assert.equal(imports.start(['chapter-01'])[0].id, jobs[0].id);
  assert.throws(() => f.library.forModule('chapter-01'));
  release(); await imports.idle();
  assert.equal(imports.catalog().jobs[0].status, 'completed');
  assert.equal(imports.catalog().chapters[0].usableChunks, 1);
  assert.equal(f.library.read(originalId).id, originalId);
  const chapter = f.library.forModule('chapter-01');
  assert.equal(chapter.metadata.module.importTrace?.skill, 'chapter-import');
  assert.equal(chapter.search('临床营养')[0].id, 'chapter-01-source-0');
  assert.throws(() => chapter.read(originalId));
  assert.throws(() => f.library.forModule('food-nutrients').read('chapter-01-source-0'));
  assert.throws(() => chapter.read('chapter-01-source-1'));
  assert.deepEqual(imports.start(['chapter-01']), []);
  const reopened = new EvidenceLibrary(undefined, f.directory);
  assert.equal(reopened.forModule('chapter-01').metadata.module.summary, f.report(f.chapters[0]).summary);
  assert.equal(new Set(reopened.index.chunks.map(c => c.id)).size, reopened.index.chunks.length);
});

test('无效来源不发布，失败不阻塞后续章节，可重试；重启中断任务恢复为失败', async () => {
  const f = fixture(); let fail = true;
  const imports = new ImportService(f.library, { review: async chapter => {
    const result = await f.reviewer.review(chapter);
    if (fail && chapter.metadata.module.id === 'chapter-01') result.report.sourceIds = ['other-chapter-source'];
    return result;
  } }, f.extract);
  imports.start(['chapter-01', 'chapter-03']); await imports.idle();
  assert.deepEqual(imports.catalog().jobs.map(j => j.status), ['failed', 'completed']);
  assert.throws(() => f.library.forModule('chapter-01'));
  fail = false; imports.start(['chapter-01']); await imports.idle();
  assert.equal(imports.catalog().jobs.at(-1)?.status, 'completed');
  const jobs = imports.catalog().jobs;
  jobs.push({ ...jobs[0], id: 'interrupted', moduleId: 'missing', status: 'reviewing' });
  writeFileSync(path.join(f.directory, 'import-jobs.json'), JSON.stringify(jobs));
  const restarted = new ImportService(f.library, f.reviewer, f.extract);
  assert.equal(restarted.catalog().jobs.at(-1)?.status, 'failed');
  assert.match(restarted.catalog().jobs.at(-1)!.message, /重启/);
});

test('拒绝目录缺节、跨节引用、疑义与主题共用来源及错误页码', async () => {
  const f = fixture(), chapter = f.chapters[0];
  const missing = f.report(chapter); missing.topics = [];
  assert.throws(() => validateImportReport(chapter, missing));
  const disputed = f.report(chapter); disputed.topics[0].sourceIds.push(chapter.chunks[1].id);
  assert.throws(() => validateImportReport(chapter, disputed));
  const imports = new ImportService(f.library, f.reviewer, async id => {
    const value = await f.extract(id); value.metadata.pages[0].printedPage = '999'; return value;
  });
  imports.start(['chapter-01']); await imports.idle();
  assert.equal(imports.catalog().jobs[0].status, 'failed');
  assert.equal(f.library.modules.length, 1);
});

test('HTTP目录、后台导入、动态原页范围与会话章节持久化', async () => {
  const f = fixture(), store = new LearningStore(':memory:');
  const imports = new ImportService(f.library, f.reviewer, f.extract);
  const { app } = createApp(store, f.library, undefined, imports);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function post(url: string, data: unknown) { return fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); }
  try {
    assert.equal((await post('/api/sessions', { moduleId: 'chapter-01', topic: '概念' })).status, 409);
    assert.equal((await post('/api/imports', { moduleIds: ['unknown'] })).status, 400);
    assert.equal((await post('/api/imports', { moduleIds: ['chapter-01'] })).status, 202);
    await imports.idle();
    const course = await (await fetch(base + '/api/course?moduleId=chapter-01')).json();
    assert.equal(course.module.id, 'chapter-01'); assert.equal(course.modules.length, 2);
    const reading = await (await fetch(base + '/api/textbook/chapters/chapter-01/pages')).json();
    assert.equal(reading.module.id, 'chapter-01');
    assert.deepEqual(reading.pages, [{ pdfPage: 21, printedPage: '1' }]);
    assert.equal((await fetch(base + '/api/textbook/chapters/missing/pages')).status, 409);
    const created = await (await post('/api/sessions', { moduleId: 'chapter-01', topic: '概念' })).json();
    assert.equal(created.session.moduleId, 'chapter-01');
    const restored = await (await fetch(base + '/api/sessions/' + created.session.id)).json();
    assert.equal(restored.session.moduleId, 'chapter-01');
    assert.equal((await fetch(base + '/api/textbook/pages/22.png')).status, 404);
    const old = await (await post('/api/sessions', { topic: '蛋白质' })).json();
    assert.equal(old.session.moduleId, 'food-nutrients');
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
});

test('旧会话自动迁移到第二章；脂类布局空格不影响按节检索', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'pi-chapter-migration-'));
  const file = path.join(directory, 'learning.sqlite');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT NOT NULL,topic TEXT NOT NULL,mode TEXT NOT NULL,step INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL); INSERT INTO sessions VALUES('legacy','旧记录','蛋白质','course-qa',3,'2026-01-01','2026-01-01')");
  db.close();
  const store = new LearningStore(file);
  try { assert.equal(store.getSession('legacy').moduleId, 'food-nutrients'); assert.equal(store.getSession('legacy').step, 3); }
  finally { store.close(); }
  const index = structuredClone(new EvidenceLibrary().forModule('food-nutrients').index);
  index.chunks.filter(c => c.section === '脂类').forEach(c => { c.section = '脂 类'; });
  assert.ok(new EvidenceLibrary(index).search('脂肪酸', '脂类').length > 0);
});
