import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { CourseAgent } from '../server/agent.ts';
import { LearningService } from '../server/learning.ts';
import { ContentReviewService } from '../server/content-review.ts';
import { courseModules } from '../server/workbench.ts';
import type { Mode, SessionDetail } from '../shared/types.ts';

const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
const learning = new LearningService(store, library, new CourseAgent(library, store));
const checks: { name: string; passed: boolean; detail?: string }[] = [];
async function check(name: string, work: () => unknown | Promise<unknown>) {
  try { await work(); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, detail: error instanceof Error ? error.message : '检查失败' }); }
  writeFileSync('artifacts/workbench-live-report.json', JSON.stringify({ passed: checks.every(c => c.passed), checks }, null, 2));
  console.log(name, checks.at(-1)!.passed ? 'PASS' : 'FAIL');
}
function validate(detail: SessionDetail, moduleId: string, mode: Mode) {
  const last = detail.messages.at(-1)!; assert.equal(last.trace?.skill, mode);
  assert.equal(last.answer?.insufficient, false); assert.ok(last.sources?.length);
  for (const source of last.sources || []) { assert.equal(library.read(source.sourceId).moduleId, moduleId); assert.ok(!library.read(source.sourceId).retired); }
  return last;
}
mkdirSync('artifacts', { recursive: true });
try {
  await check('23章／173节均有可用教材来源和知识点入口', () => {
    assert.equal(library.modules.length, 23); assert.equal(library.modules.reduce((n, m) => n + m.sections.length, 0), 173);
    const unavailable: string[] = [];
    for (const module of courseModules(library)) for (const section of module.sections) {
      if (!library.index.chunks.some(c => c.moduleId === module.id && c.section === section && c.usable && !c.retired)) unavailable.push(`${module.chapter}/${section}`);
      assert.ok(module.topics?.find(t => t.section === section)?.names.length);
    }
    assert.deepEqual(unavailable, []);
  });
  await check('418页原页盘点、独立复核及当前来源可追溯', () => {
    const reviews = new ContentReviewService(library), overview = reviews.overview();
    assert.equal(overview.total, 418); assert.equal(overview.completed, 418); assert.equal(overview.failed, 0); assert.equal(overview.coverageGaps, 0);
    for (const page of overview.pages) {
      const version = reviews.getVersion(page.versionId!); assert.ok(version.imageHash); assert.ok(version.verification.coverageComplete);
      reviews.pageImage(version.id, page.pdfPage);
      for (const object of version.objects) {
        if (object.status === 'verified') { assert.ok(object.sourceId); assert.equal(library.read(object.sourceId!).reviewVersionId, version.id); }
        else assert.equal(object.sourceId, undefined);
      }
    }
  });
  await Promise.all([
    check('第一章真实答疑', async () => {
      const session = store.createSession('现代临床营养理念——价值营养', 'course-qa', 'chapter-01');
      validate((await learning.chat(session.id, '本章如何定义价值营养？请简要解释并引用原文。', 'course-qa')).detail, 'chapter-01', 'course-qa');
    }),
    check('第六章真实分步讲解与理解检查', async () => {
      const module = library.modules.find(m => m.id === 'chapter-06')!, section = module.sections[0];
      const session = store.createSession(section, 'step-by-step', module.id, section);
      const result = await learning.chat(session.id, `请一步一步讲解${section}，只讲第一个小目标，然后给我一个理解检查问题。`, 'step-by-step');
      const last = validate(result.detail, module.id, 'step-by-step'); assert.ok(last.answer?.checkQuestion); assert.ok(result.detail.session.step > 0);
    }),
    check('第十章真实重点梳理，适配本章内容', async () => {
      const session = store.createSession('全章', 'key-points', 'chapter-10');
      const last = validate((await learning.chat(session.id, '请按本章不同小节梳理肠内营养的核心概念、适用条件和易混点，引用不同小节的教材依据。', 'key-points')).detail, 'chapter-10', 'key-points');
      assert.ok(last.answer?.blocks.length);
    }),
  ]);
  await Promise.all([
    check('已复核表2-1进入真实答疑与引用', async () => {
      const session = store.createSession('碳水化合物', 'course-qa', 'food-nutrients', '碳水化合物');
      const last = validate((await learning.chat(session.id, '请检索已经原页复核的表2-1，糖醇包括哪些组成？引用表格原文。', 'course-qa')).detail, 'food-nutrients', 'course-qa');
      assert.ok(last.sources?.some(s => s.reviewVersionId && library.read(s.sourceId).contentKind === 'table'));
      assert.match(last.text, /山梨醇/); assert.match(last.text, /甘露醇/);
    }),
    check('第二十三章真实答疑与章内引用', async () => {
      const session = store.createSession('延续营养管理的概念', 'course-qa', 'chapter-23');
      validate((await learning.chat(session.id, '请依据本章概述延续营养管理的内涵，引用原文。', 'course-qa')).detail, 'chapter-23', 'course-qa');
    }),
  ]);
  await check('第三章真实出题、答案隐藏、提交评分及错因诊断', async () => {
    const session = store.createSession('中国居民膳食指南', 'self-test', 'chapter-03');
    const result = await learning.chat(session.id, '请依据本章膳食指南的基本准则生成5道自测题，3道单选与2道简答。', 'self-test');
    const quiz = result.detail.quizzes[0]; assert.equal(quiz?.questions.length, 5);
    for (const q of quiz.questions) { assert.equal(q.expectedAnswer, undefined); assert.equal(q.explanation, undefined); }
    const first = quiz.questions[0], privateQ = store.getQuestion(first.id).question;
    for (const ref of privateQ.citations) assert.equal(library.read(ref.sourceId).moduleId, 'chapter-03');
    const answer = first.type === 'single' ? ['A', 'B', 'C', 'D'].find(a => a !== privateQ.answer)! : '暂时不知道。';
    const graded = await learning.submit(first.id, answer);
    assert.equal(graded.detail.quizzes[0].questions[0].submittedAnswer, answer);
    assert.equal(graded.detail.quizzes[0].questions[0].status, 'graded');
    validate((await learning.chat(session.id, '请结合刚才已提交的作答分析可能错因，给出有教材依据的复习建议。', 'error-diagnosis')).detail, 'chapter-03', 'error-diagnosis');
  });
} finally { store.close(); console.log(JSON.stringify({ passed: checks.every(c => c.passed), checks })); if (checks.some(c => !c.passed)) process.exitCode = 1; }
