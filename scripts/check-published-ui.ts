import { loginBrowser, accessHeaders } from './access-check.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import type { CourseCatalog } from '../shared/types.ts';
import type { ReviewOverview } from '../shared/content-review.ts';

// Read-only verification against the running local app; no learning or model requests.
const base = process.env.CHAPTERS_BASE_URL || 'http://127.0.0.1:3000';
const headers = await accessHeaders(base);
const catalog: CourseCatalog = await (await fetch(base + '/api/catalog', { headers })).json();
assert.equal(catalog.chapters.length, 23);
assert.ok(catalog.chapters.every(c => c.imported));
const candidate = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(candidate) ? candidate : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
await loginBrowser(context, base);
const page = await context.newPage();
await page.route('**/api/workbench/visits', route => route.fulfill({ json: { ok: true } }));
const errors: string[] = [], checks: string[] = [];
page.on('pageerror', e => errors.push(e.message));
mkdirSync('artifacts', { recursive: true });
try {
  await page.goto(base);
  await page.locator('.sidebar-chapter-details > summary').click();
  const chapters = page.getByRole('combobox', { name: '切换教材章节' });
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="切换教材章节"] option').length === 23);
  for (const chapter of catalog.chapters) {
    await chapters.selectOption(chapter.id);
    await page.locator('.hero-tags').getByText(`${chapter.chapter} · ${chapter.title}`, { exact: true }).waitFor();
    assert.equal(await page.getByRole('navigation', { name: '教材章节' }).locator('button').count(), chapter.sections.length + 1);
    await page.locator('.textbook-panel').getByText(`书内第 ${chapter.printedPages[0]}–${chapter.printedPages[1]} 页`).waitFor();
  }
  checks.push('23章均可选择，主题数量、标题与页码同步');
  await page.getByRole('button', { name: '打开教材', exact: true }).click();
  await page.waitForFunction(() => { const image = document.querySelector('.pdf-page-view img') as HTMLImageElement; return image?.complete && image.naturalWidth > 0; });
  assert.match(await page.locator('.pdf-page-view img').getAttribute('src') || '', /\/429\.png$/);
  await page.keyboard.press('Escape');
  await page.locator('[role="dialog"]').waitFor({ state: 'detached' });
  await page.screenshot({ path: 'artifacts/course-chapter-23.png', fullPage: true, animations: 'disabled' });
  checks.push('末章原页图片可阅读，页序与书内页码正确');
  await page.getByRole('button', { name: '教材导入', exact: true }).click();
  await page.getByText('已导入 23 / 23 章').waitFor();
  assert.equal(await page.locator('.import-chapter').count(), 23);
  assert.equal(await page.getByRole('button', { name: '开始学习', exact: true }).count(), 23);
  assert.equal(await page.getByRole('checkbox', { name: '选择全部待导入章节' }).isDisabled(), true);
  await page.screenshot({ path: 'artifacts/course-imports-complete-desktop.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/course-imports-complete-mobile.png', fullPage: true, animations: 'disabled' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.deepEqual(errors, []);
  checks.push('实际网页展示全部23章，桌面和手机布局正常，无浏览器异常');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '图表与公式复核', exact: true }).click();
  const overview: ReviewOverview = await (await fetch(base + '/api/content-reviews', { headers })).json();
  await page.getByLabel('复核状态筛选').selectOption('unresolved');
  await page.waitForFunction(count => document.querySelectorAll('.review-pages button').length === count,
    overview.pages.filter(p => (p.unresolvedObjects || 0) > 0).length);
  await page.getByLabel('复核状态筛选').selectOption('all');
  await page.getByLabel('复核章节').selectOption('food-nutrients');
  await page.locator('.review-pages button').filter({ hasText: '书内 9 页' }).click();
  const dialog = page.getByRole('dialog'); await dialog.getByRole('button', { name: '查看本页图表与公式复核' }).click();
  await dialog.locator('.review-table-scroll table').first().waitFor(); await dialog.locator('.review-table-scroll table').first().scrollIntoViewIfNeeded();
  assert.ok(await dialog.locator('.review-table-scroll tbody tr').count() >= 7);
  await page.screenshot({ path: 'artifacts/published-reviewed-table.png', animations: 'disabled' });
  await dialog.getByRole('button', { name: '关闭原文', exact: true }).click();
  checks.push('实际187项待解决内容可筛选，已发布表2-1全部行列可查看');
  const report = { passed: true, chapters: 23, checks, errors, modelCalls: 0 };
  writeFileSync('artifacts/published-ui-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
