import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { CourseAgent } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningService } from '../server/learning.ts';
import { LearningStore } from '../server/store.ts';

// Calls the configured model; all learning records remain in an in-memory database.
const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
const agent = new CourseAgent(library, store), learning = new LearningService(store, library, agent);
const checks: { name: string; passed: boolean; detail?: string }[] = [];
async function check(name: string, run: () => unknown | Promise<unknown>) {
  try { await run(); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, detail: (error as Error).message }); }
  console.log(name, checks.at(-1)!.passed ? 'PASS' : 'FAIL');
}
try {
  await check('全书23章与418页逐页来源完整，22章有真实导入Agent记录', () => {
    assert.equal(library.modules.length, 23);
    assert.equal(library.metadata.pages.length, 418);
    assert.deepEqual(library.metadata.pages.map(p => p.pdfPage), Array.from({ length: 418 }, (_, i) => i + 21));
    assert.ok(library.metadata.pages.every(p => p.footerVerified && Number(p.printedPage) === p.pdfPage - 20));
    for (const module of library.modules) {
      const scoped = library.forModule(module.id);
      assert.ok(scoped.index.chunks.some(c => c.usable));
      assert.ok(module.sections.every(section => scoped.index.chunks.some(c => c.section === section)));
      if (module.id !== 'food-nutrients') {
        assert.equal(module.importTrace?.skill, 'chapter-import');
        assert.ok(module.importTrace?.tools.includes('read_import_chapter'));
        assert.equal(module.topics?.length, module.sections.length);
        for (const topic of module.topics || []) for (const id of topic.sourceIds) {
          assert.equal(scoped.read(id).section, topic.section);
        }
      }
    }
  });
  for (const [moduleId, topic, question] of [
    ['chapter-01', '现代临床营养理念——价值营养', '本章如何定义价值营养？请简要解释并引用原文。'],
    ['chapter-23', '延续营养管理的概念', '请依据本章概述延续营养管理的内涵，引用原文。'],
  ]) await check(`${moduleId}真实答疑与章节引用隔离`, async () => {
    const session = store.createSession(topic, 'course-qa', moduleId);
    const result = await learning.chat(session.id, question, 'course-qa');
    const answer = result.detail.messages.at(-1)!;
    assert.equal(answer.answer?.insufficient, false);
    assert.ok(answer.sources?.length);
    for (const source of answer.sources || []) assert.equal(library.read(source.sourceId).moduleId, moduleId);
  });
  await check('第三章真实自测生成及全部题目依据属于第三章', async () => {
    const session = store.createSession('中国居民膳食指南', 'self-test', 'chapter-03');
    const result = await learning.chat(session.id, '请依据本章膳食指南的基本准则生成5道自测题，3道单选与2道简答。', 'self-test');
    assert.equal(result.detail.quizzes[0]?.questions.length, 5);
    for (const question of result.detail.quizzes[0].questions) {
      assert.equal(question.expectedAnswer, undefined);
      for (const citation of store.getQuestion(question.id).question.citations)
        assert.equal(library.read(citation.sourceId).moduleId, 'chapter-03');
    }
  });
} finally {
  store.close(); mkdirSync('artifacts', { recursive: true });
  const report = { passed: checks.every(c => c.passed), modules: library.modules.length,
    pages: library.metadata.pages.length, chunks: library.index.chunks.length,
    usableChunks: library.index.chunks.filter(c => c.usable).length, checks };
  writeFileSync('artifacts/chapters-live-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}
