import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';

// Exercise navigation and source reading without model calls or real learning records.
const store = new LearningStore(':memory:');
const { app } = createApp(store, new EvidenceLibrary());
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const page = await browser.newPage({ viewport: { width: 1586, height: 992 }, locale: 'zh-CN', reducedMotion: 'reduce' });
await loginBrowser(page.context(), `http://127.0.0.1:${address.port}`, { initialize: true });
const errors: string[] = [], checks: string[] = [];
page.on('pageerror', error => errors.push(error.message));
const screenshots = 'artifacts/editorial-ui';
mkdirSync(screenshots, { recursive: true });
async function capture(name: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: horizontal overflow`);
  await page.screenshot({ path: `${screenshots}/${name}.png`, fullPage: false });
}
async function navigate(name: string) {
  if (await page.getByRole('button', { name: '打开导航', exact: true }).isVisible()) {
    await page.getByRole('button', { name: '打开导航', exact: true }).click();
  }
  await page.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name, exact: true }).click();
}
try {
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.locator('.book-chapter').last().waitFor();
  await capture('overview-desktop');
  await page.getByLabel('搜索教材', { exact: true }).fill('蛋白质');
  await page.getByLabel('搜索教材', { exact: true }).press('Enter');
  await page.locator('.book-search-results > button').first().waitFor();
  assert.equal(await page.getByLabel('全书搜索', { exact: true }).inputValue(), '蛋白质');
  await page.locator('.book-search-results > button').first().click();
  await page.locator('.chapter-hero').waitFor();
  await navigate('全书总览');
  await page.locator('.book-chapter').last().waitFor();
  assert.equal(await page.getByLabel('全书搜索', { exact: true }).inputValue(), '');
  checks.push('顶栏搜索、打开知识点、返回完整目录');

  await page.getByLabel('切换教材章节').selectOption('food-nutrients');
  await page.getByRole('navigation', { name: '本章小节目录', exact: true }).getByRole('button', { name: /蛋白质/ }).click();
  await page.locator('.chapter-focus').getByText('蛋白质', { exact: true }).waitFor();
  assert.equal(await page.locator('.mode-card').count(), 5);
  await page.locator('.continue-learning').click();
  assert.match(await page.getByLabel('学习问题', { exact: true }).inputValue(), /蛋白质/);
  assert.ok(await page.getByLabel('学习问题', { exact: true }).evaluate(element => element === document.activeElement));
  assert.equal(await page.locator('.messages .message').count(), 0);
  await capture('chapter-desktop');
  checks.push('右侧目录切换小节、五项学习入口、继续学习准备问题并聚焦');

  const chapterIds = await page.getByLabel('切换教材章节').locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  const previousChapter = page.getByRole('button', { name: '上一章', exact: true });
  const nextChapter = page.getByRole('button', { name: '下一章', exact: true });
  async function arrowOffset(targetPage: typeof page) {
    const arrow = (await targetPage.getByRole('button', { name: '下一章', exact: true }).boundingBox())!;
    const region = (await targetPage.locator('.chapter-browser').boundingBox())!;
    return { x: arrow.x - region.x, y: arrow.y - region.y };
  }
  await page.getByLabel('切换教材章节').selectOption(chapterIds[0]);
  assert.ok(await previousChapter.isDisabled());
  const firstChapterArrow = await arrowOffset(page);
  await nextChapter.click();
  assert.equal(await page.getByLabel('切换教材章节').inputValue(), chapterIds[1]);
  assert.deepEqual(await arrowOffset(page), firstChapterArrow, '桌面端第一章切到第二章时箭头位置应固定');
  assert.equal(await page.getByLabel('学习问题', { exact: true }).inputValue(), '');
  assert.equal(await page.locator('.chapter-focus strong').innerText(), '全章学习');
  await previousChapter.click();
  assert.equal(await page.getByLabel('切换教材章节').inputValue(), chapterIds[0]);
  await page.getByLabel('切换教材章节').selectOption(chapterIds.at(-1)!);
  assert.ok(await nextChapter.isDisabled());
  assert.ok(await previousChapter.isEnabled());
  checks.push('两侧箭头按教材顺序切章，首尾禁用，并重置学习范围与草稿');

  // Native touch events exercise browser scrolling as well as React's swipe handlers.
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  try {
    await loginBrowser(mobile.context(), `http://127.0.0.1:${address.port}`, { initialize: true });
    await mobile.goto(`http://127.0.0.1:${address.port}`);
    await mobile.locator('.book-chapter').last().waitFor();
    await mobile.getByRole('button', { name: '打开导航', exact: true }).click();
    await mobile.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name: '学习工作台', exact: true }).click();
    await mobile.locator('.chapter-browser').waitFor();
    const cdp = await mobile.context().newCDPSession(mobile);
    async function swipe(x: number, y: number, dx: number, dy: number) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 6; step++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * step / 6, y: y + dy * step / 6 }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    async function currentChapter() { return mobile.getByLabel('切换教材章节').inputValue(); }
    const hero = (await mobile.locator('.chapter-hero').boundingBox())!;
    const swipeY = hero.y + 180;
    const firstMobileArrow = await arrowOffset(mobile);
    await swipe(280, swipeY, -160, 3);
    assert.equal(await currentChapter(), chapterIds[1]);
    assert.deepEqual(await arrowOffset(mobile), firstMobileArrow, '移动端第一章切到第二章时箭头位置应固定');
    await swipe(100, swipeY, 160, 3);
    assert.equal(await currentChapter(), chapterIds[0]);
    await swipe(100, swipeY, 160, 0);
    assert.equal(await currentChapter(), chapterIds[0]);
    await swipe(260, swipeY, -30, 1);
    assert.equal(await currentChapter(), chapterIds[0]);
    await swipe(240, swipeY, -30, -130);
    assert.equal(await currentChapter(), chapterIds[0]);
    assert.ok(await mobile.evaluate(() => window.scrollY > 0), '上下滑动仍可滚动页面');
    await mobile.getByLabel('学习问题', { exact: true }).scrollIntoViewIfNeeded();
    const composer = (await mobile.getByLabel('学习问题', { exact: true }).boundingBox())!;
    await swipe(270, composer.y + composer.height / 2, -150, 0);
    assert.equal(await currentChapter(), chapterIds[0]);
    await mobile.evaluate(() => window.scrollTo(0, 0));
    await mobile.locator('.chapter-browser').scrollIntoViewIfNeeded();
    await mobile.getByRole('button', { name: '下一章', exact: true }).click();
    assert.equal(await currentChapter(), chapterIds[1]);
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await mobile.screenshot({ path: `${screenshots}/chapter-navigation-mobile.png`, fullPage: false });
    checks.push('390px原生触摸：左右切章、边界保护、短滑不触发、上下正常滚动、输入区不切章，手机箭头可点击');
    await cdp.detach();
  } finally { await mobile.close(); }

  await page.getByRole('button', { name: '打开教材', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('.page-image-wrap img').waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector('.page-image-wrap img') as HTMLImageElement;
    return image?.complete && image.naturalWidth > 0;
  });
  await capture('reader-desktop');
  await dialog.getByRole('button', { name: '关闭原文', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  checks.push('教材原页正确加载与关闭');

  for (const [width, height, suffix] of [[1586, 992, 'desktop'], [1024, 900, 'tablet'], [390, 844, 'mobile']] as const) {
    await page.setViewportSize({ width, height });
    await navigate('学习工作台');
    await page.locator('.chapter-hero').waitFor();
    await capture(`chapter-${suffix}`);
    for (const [name, selector, slug] of [
      ['全书总览', '.book-chapter', 'overview'],
      ['学习记录', '.records-view', 'records'],
      ['复习中心', '.revision-center', 'revision'],
      ['知识图谱', '.graph-header', 'graph'],
      ['图表与公式复核', '.content-review-dashboard', 'review'],
      ['教材导入', '.import-overview', 'imports'],
    ]) {
      await navigate(name);
      await page.locator(selector).first().waitFor();
      await capture(`${slug}-${suffix}`);
    }
    checks.push(`${width}px：全部七个页面可切换，无横向溢出`);
  }
  assert.deepEqual(errors, []);
  const report = { ok: true, checks, errors, realModel: false, isolatedLearningRecords: true };
  writeFileSync(`${screenshots}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} catch (error) {
  await page.screenshot({ path: `${screenshots}/failure.png`, fullPage: true });
  throw error;
} finally {
  await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  store.close();
}
