import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.ts';
import { AppError, root } from '../server/config.ts';
import { EvidenceLibrary, type CourseIndex } from '../server/evidence.ts';
import { type ChapterReviewer } from '../server/import-agent.ts';
import { ImportService } from '../server/imports.ts';
import { LearningStore } from '../server/store.ts';

// Real PDF extraction with a deterministic reviewer; no model calls or real learning records.
mkdirSync('artifacts', { recursive: true });
const fixturePath = path.join(root, 'artifacts/import-ui-chapter.json');
await promisify(execFile)('python', ['scripts/import_chapter.py', '--chapter', 'chapter-01', '--output', fixturePath],
  { cwd: root, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, windowsHide: true });
const chapter: CourseIndex = JSON.parse(readFileSync(fixturePath, 'utf8'));
const directory = mkdtempSync(path.join(tmpdir(), 'pi-import-ui-'));
writeFileSync(path.join(directory, 'index.json'), JSON.stringify(new EvidenceLibrary().forModule('food-nutrients').index));
copyFileSync(path.join(root, 'data/course/catalog.json'), path.join(directory, 'catalog.json'));
mkdirSync(path.join(directory, 'pages'));
copyFileSync(path.join(root, 'data/course/pages/21.png'), path.join(directory, 'pages/21.png'));
const library = new EvidenceLibrary(undefined, directory), store = new LearningStore(':memory:');
let release!: () => void, attempts = 0;
const gate = new Promise<void>(resolve => { release = resolve; });
const reviewer: ChapterReviewer = { review: async extracted => {
  if (++attempts === 1) throw new AppError('FIXTURE_FAILURE', '导入未完成，请重试。');
  await gate;
  const topics = extracted.metadata.module.sections.map(section => {
    const source = extracted.chunks.find(c => c.section === section && c.usable);
    return { section, names: source ? ['教材基本概念', '本节学习范围'] : [], sourceIds: source ? [source.id] : [] };
  });
  return { report: { summary: '本章介绍临床营养学的发展历史、现代理念与未来展望。',
    sourceIds: [extracted.chunks.find(c => c.usable)!.id], topics, issues: [] },
    trace: { skill: 'chapter-import', tools: ['read_import_chapter'], durationMs: 1 } };
} };
const imports = new ImportService(library, reviewer, async () => structuredClone(chapter));
const { app } = createApp(store, library, undefined, imports);
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const candidate = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(candidate) ? candidate : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
await loginBrowser(context, base, { initialize: true });
const page = await context.newPage();
const errors: string[] = [], checks: string[] = [];
page.on('pageerror', e => errors.push(e.message));
try {
  await page.goto(base);
  await page.getByRole('button', { name: '教材导入', exact: true }).click();
  await page.locator('.import-chapter').last().waitFor();
  assert.equal(await page.locator('.import-chapter').count(), 23);
  await page.getByText('已导入 1 / 23 章').waitFor();
  const first = page.locator('.import-chapter').first();
  await first.getByRole('checkbox').check();
  await page.getByRole('button', { name: /导入所选章节/ }).click();
  await first.getByRole('button', { name: '重试导入' }).waitFor();
  checks.push('完整目录、章节勾选、失败状态与重试入口');
  await first.getByRole('button', { name: '重试导入' }).click();
  await first.getByText(/Agent 正在整理/).waitFor();
  assert.equal(await page.getByRole('combobox', { name: '切换教材章节' }).locator('option').count(), 1);
  await page.getByRole('button', { name: '学习工作台' }).click();
  await page.getByRole('button', { name: '教材导入', exact: true }).click();
  await first.getByText(/Agent 正在整理/).waitFor();
  release(); await imports.idle();
  await page.getByText('已导入 2 / 23 章').waitFor();
  checks.push('离开页面任务继续、校验前不可选、校验后自动展示');
  await page.screenshot({ path: 'artifacts/import-desktop.png', fullPage: true, animations: 'disabled' });
  await first.getByRole('button', { name: '开始学习' }).click();
  await page.locator('.hero-tags').getByText('第一章 · 绪论').waitFor();
  assert.equal(await page.getByRole('combobox', { name: '切换教材章节' }).inputValue(), 'chapter-01');
  await page.getByRole('button', { name: '打开教材', exact: true }).click();
  const image = page.locator('.pdf-page-view img');
  await image.waitFor();
  await page.waitForFunction(() => { const image = document.querySelector('.pdf-page-view img') as HTMLImageElement; return image?.complete && image.naturalWidth > 0; });
  assert.match(await image.getAttribute('src') || '', /\/21\.png$/);
  await page.keyboard.press('Escape');
  checks.push('章节切换同步标题、主题和原页阅读');
  const response = await page.request.post(base + '/api/sessions', { data: { topic: chapter.metadata.module.sections[0], moduleId: 'chapter-01' } });
  const saved = await response.json();
  await page.evaluate(id => localStorage.setItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-session`, id), saved.session.id);
  await page.reload();
  await page.waitForFunction(() => (document.querySelector('[aria-label="切换教材章节"]') as HTMLSelectElement)?.value === 'chapter-01');
  await page.getByRole('combobox', { name: '切换教材章节' }).selectOption('food-nutrients');
  await page.getByRole('button', { name: '学习记录', exact: true }).click();
  await page.locator('.record-list button').first().click();
  await page.waitForFunction(() => (document.querySelector('[aria-label="切换教材章节"]') as HTMLSelectElement)?.value === 'chapter-01');
  checks.push('刷新及历史记录恢复正确章节');
  await page.getByRole('button', { name: '教材导入', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/import-mobile.png', fullPage: true, animations: 'disabled' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.deepEqual(errors, []);
  checks.push('手机导入布局无横向溢出、无浏览器异常');
  writeFileSync('artifacts/import-ui-report.json', JSON.stringify({ checks, errors, modelCalls: 0 }, null, 2));
  console.log(JSON.stringify({ checks, errors, modelCalls: 0 }, null, 2));
} finally {
  release(); await imports.idle(); await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve())); store.close();
}
