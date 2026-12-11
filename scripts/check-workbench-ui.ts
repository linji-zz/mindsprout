import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { ContentReviewService } from '../server/content-review.ts';
import { pageExtractionSchema } from '../shared/content-review.ts';
import type { VisualReviewer } from '../server/visual-review-agent.ts';

// Real full-book content/images; isolated records/review versions and deterministic reviewer.
const original = new EvidenceLibrary();
const directory = mkdtempSync(path.join(tmpdir(), 'pi-workbench-ui-'));
writeFileSync(path.join(directory, 'index.json'), JSON.stringify(original.index));
copyFileSync(path.join(original.courseDir, 'catalog.json'), path.join(directory, 'catalog.json'));
symlinkSync(path.join(original.courseDir, 'pages'), path.join(directory, 'pages'), 'junction');
mkdirSync(path.join(directory, 'knowledge-graphs'));
copyFileSync(path.join(original.courseDir, 'knowledge-graphs/state.json'), path.join(directory, 'knowledge-graphs/state.json'));
symlinkSync(path.join(original.courseDir, 'knowledge-graphs/versions'), path.join(directory, 'knowledge-graphs/versions'), 'junction');
const library = new EvidenceLibrary(structuredClone(original.index), directory), store = new LearningStore(':memory:');
let revision = 0;
const reviewer: VisualReviewer = {
  extract: async () => pageExtractionSchema.parse({ summary: '表2-1的行列与单位复核', objects: [{ kind: 'table', title: `表2-1 复核版本 ${++revision}`,
    section: '碳水化合物', bbox: [.09, .46, .87, .64], transcription: '分类 | 亚组 | 组成\n糖（1～2个单糖） | 单糖 | 葡萄糖、果糖',
    headers: ['分类', '亚组', '组成'], rows: [['糖（1～2个单糖）', '单糖', '葡萄糖、果糖']], sourceIds: [], complete: true, issue: '' }] }),
  verify: async (_input, e) => ({ coverageComplete: true, coverageIssue: '', objects: e.objects.map((_, index) => ({ index, matchesOriginal: true, structureCorrect: true, numbersUnitsCorrect: true, issue: '' })) }),
};
const reviews = new ContentReviewService(library, reviewer, 1);
reviews.start({ pdfPages: [29], force: true });
while (reviews.overview().running) await new Promise(r => setTimeout(r, 10));
const module = library.modules.find(m => m.id === 'chapter-03')!, section = module.sections[0];
const session = store.createSession(section, 'self-test', module.id, section);
const source = library.index.chunks.find(c => c.moduleId === module.id && c.usable && !c.retired)!;
const citation = { sourceId: source.id, quote: source.text.slice(0, 80) };
const quizId = store.createQuiz(session.id, '隔离的未完成练习', Array.from({ length: 5 }, (_, i) => ({ type: 'short' as const, topic: section,
  prompt: `练习 ${i + 1}：请解释本节概念`, answer: '服务端参考答案', rubric: ['依据教材'], explanation: '服务端解析', citations: [citation] })));
store.addMessage(session.id, { role: 'assistant', mode: 'self-test', text: '学习练习', quizId });
const question = store.quizzes(session.id)[0].questions[0]; store.beginAttempt(question.id, '我的初次回答');
store.completeAttempt(question.id, { kind: 'feedback', verdict: 'incorrect', score: 0, blocks: [], possibleCause: '概念需要复习', followUp: '', nextPractice: '回到本节' }, [], { skill: 'error-diagnosis', tools: [], evidenceIds: [], durationMs: 0 });
const { app } = createApp(store, library, undefined, undefined, undefined, reviews);
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string'); const base = `http://127.0.0.1:${address.port}`;
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', reducedMotion: 'reduce' });
await loginBrowser(context, base, { initialize: true });
const page = await context.newPage(); const errors: string[] = [], checks: string[] = [];
page.on('pageerror', e => errors.push(e.message));
mkdirSync('artifacts', { recursive: true });
try {
  await page.goto(base);
  await page.locator('.book-chapter').last().waitFor(); assert.equal(await page.locator('.book-chapter').count(), 23);
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll<HTMLImageElement>('.chapter-card-art')];
    return images.length === 23 && images.every(image => image.complete && image.naturalWidth > 0);
  });
  const chapterArt = new Map(await page.locator('.book-chapter').evaluateAll(cards => cards.map(card => [
    card.getAttribute('data-chapter')!, card.querySelector<HTMLImageElement>('.chapter-card-art')!.getAttribute('src')!,
  ] as [string, string])));
  assert.equal(new Set(chapterArt.values()).size, 23);
  checks.push('23章卡片的独立SVG均成功加载且互不重复');
  await page.screenshot({ path: 'artifacts/workbench-overview-desktop.png', fullPage: true });
  let sections = 0, topics = 0;
  for (const chapter of await page.locator('.book-chapter').all()) { await chapter.locator('summary').click(); sections += await chapter.locator('.book-section-link').count(); topics += await chapter.locator('.book-topic-links button').count(); }
  assert.equal(sections, 173); assert.ok(topics > 1500); checks.push(`23章／173节及${topics}个知识点入口`);
  await page.getByRole('textbox', { name: '全书搜索' }).fill('延续营养管理');
  await page.locator('.book-search-results>button').first().click();
  await page.locator('.hero-tags').getByText('第二十三章', { exact: false }).waitFor();
  assert.equal(await page.getByLabel('切换教材章节').inputValue(), 'chapter-23');
  checks.push('跨章搜索与范围切换');
  for (const chapter of library.modules) {
    await page.getByLabel('切换教材章节').selectOption(chapter.id);
    await page.locator('.hero-tags').getByText(chapter.title, { exact: false }).waitFor();
    await page.waitForFunction(id => {
      const image = document.querySelector<HTMLImageElement>('.chapter-illustration');
      return image?.dataset.chapterArt === id && image.complete && image.naturalWidth > 0;
    }, chapter.id);
    assert.equal(await page.locator('.chapter-illustration').getAttribute('src'), chapterArt.get(chapter.id));
    assert.equal(await page.locator('.mode-card').count(), 5);
    await page.getByRole('button', { name: '打开教材', exact: true }).click();
    const dialog = page.getByRole('dialog'); await dialog.locator('.page-image-wrap img').waitFor();
    await page.waitForFunction(() => { const img = document.querySelector('.page-image-wrap img') as HTMLImageElement; return img?.complete && img.naturalWidth > 0; });
    assert.ok((await dialog.locator('.page-image-wrap img').getAttribute('src'))?.includes(`/${chapter.pdfPages[0]}.png`));
    await dialog.getByRole('button', { name: '关闭原文', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  }
  checks.push('全部23章的专属插画随章节切换、五项入口和真实教材原页');
  await page.getByRole('button', { name: '全书总览', exact: true }).click();
  const chapter3 = page.locator('[data-chapter="chapter-03"]'); await chapter3.locator('summary').click();
  const topic = await chapter3.locator('.book-topic-links button').first().innerText(); await chapter3.locator('.book-topic-links button').first().click();
  await page.locator('.scope-chip').getByText(topic, { exact: true }).waitFor();
  assert.equal(await page.getByLabel('切换教材章节').inputValue(), 'chapter-03');
  await page.locator('.chapter-graph-entry').click(); await page.locator('.knowledge-canvas').waitFor();
  checks.push('知识点学习范围与图谱联动');
  await page.getByRole('button', { name: '学习记录', exact: true }).click();
  await page.getByLabel('学习记录章节筛选').selectOption('chapter-03');
  await page.getByLabel('学习记录练习状态').selectOption('unfinished');
  assert.equal(await page.locator('.record-list .record-open').count(), 1); await page.locator('.record-list').getByText('4 题未作答', { exact: true }).waitFor();
  await page.getByLabel('学习记录章节筛选').selectOption('chapter-01'); assert.equal(await page.locator('.record-list .record-open').count(), 0);
  await page.getByRole('button', { name: /^复习中心/ }).click(); await page.getByLabel('复习章节筛选').selectOption('chapter-03');
  assert.equal(await page.locator('.rv-wrong-task').count(), 1); checks.push('按章筛选历史、未完成练习及错题');
  await page.getByRole('button', { name: '图表与公式复核', exact: true }).click();
  await page.getByLabel('复核章节').selectOption('food-nutrients'); await page.locator('.review-pages button').filter({ hasText: '书内 9 页' }).click();
  const dialog = page.getByRole('dialog'); await dialog.getByRole('button', { name: '查看本页图表与公式复核' }).click();
  await dialog.getByRole('heading', { name: '表2-1 复核版本 1', exact: true }).waitFor();
  assert.equal(await dialog.locator('.review-table-scroll tbody tr').count(), 1);
  await dialog.getByText('纠正内容并重新核验', { exact: true }).click();
  await dialog.getByRole('textbox', { name: '本页纠正建议' }).fill('请再次对照原页核对表格第一行。');
  await dialog.getByRole('button', { name: '提交纠正并核验', exact: true }).click();
  await dialog.getByRole('heading', { name: '表2-1 复核版本 2', exact: true }).waitFor();
  await dialog.getByRole('button', { name: '查看上一版本', exact: true }).click(); await dialog.getByRole('heading', { name: '表2-1 复核版本 1', exact: true }).waitFor();
  await dialog.getByRole('button', { name: '回到最新版本', exact: true }).click();
  await page.screenshot({ path: 'artifacts/workbench-review-desktop.png', fullPage: false });
  checks.push('复核表格展示、纠正后核验、版本历史恢复');
  await dialog.getByRole('button', { name: '关闭原文', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  await page.reload(); await page.locator('.book-chapter').last().waitFor();
  await page.getByRole('button', { name: '学习记录', exact: true }).click(); await page.locator('.record-list .record-open').first().click();
  await page.getByRole('heading', { name: session.title, exact: true }).waitFor();
  assert.equal(await page.getByLabel('切换教材章节').inputValue(), 'chapter-03'); checks.push('刷新与学习记录恢复');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开导航', exact: true }).click(); await page.getByRole('button', { name: '全书总览', exact: true }).click();
  await page.locator('.book-chapter').last().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: 'artifacts/workbench-overview-mobile.png', fullPage: true }); checks.push('390px手机目录与无横向溢出');
  assert.deepEqual(errors, []);
  writeFileSync('artifacts/workbench-ui-report.json', JSON.stringify({ checks, errors, chapters: 23, sections, topicLinks: topics, realModel: false, isolatedData: directory }, null, 2));
  console.log(JSON.stringify({ ok: true, checks, sections, topics }));
} finally { await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
