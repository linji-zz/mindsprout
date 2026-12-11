import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { loginBrowser } from './access-check.ts';

const store = new LearningStore(':memory:');
const { app } = createApp(store, new EvidenceLibrary());
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const context = await browser.newContext({ viewport: { width: 1536, height: 1024 }, reducedMotion: 'reduce', locale: 'zh-CN' });
await loginBrowser(context, base, { initialize: true });
const page = await context.newPage();
const errors: string[] = [], results: object[] = [];
page.on('pageerror', error => errors.push(error.message));
const directory = 'artifacts/chapter-height-ui';
// Keep the normalized card near the original responsive height, rather than reserving every topic's full text.
const heightLimits: Record<number, number> = { 1536: 610, 1586: 650, 1250: 570, 1080: 565, 760: 555, 390: 530, 320: 590 };
mkdirSync(directory, { recursive: true });
async function geometry() {
  await page.evaluate(() => scrollTo(0, 0));
  return page.evaluate(() => {
    const hero = document.querySelector('.chapter-hero')!.getBoundingClientRect();
    const button = document.querySelector('.continue-learning')!.getBoundingClientRect();
    const focusRect = document.querySelector('.chapter-focus')!.getBoundingClientRect();
    const title = document.querySelector<HTMLElement>('.chapter-hero h1')!;
    const focus = document.querySelector<HTMLElement>('.chapter-focus strong')!;
    return {
      hero: hero.height, browser: document.querySelector('.chapter-browser')!.getBoundingClientRect().height,
      button: button.top - hero.top, footer: document.querySelector('.chapter-browser-footer')!.getBoundingClientRect().top - hero.top,
      modes: document.querySelector('.mode-grid')!.getBoundingClientRect().top - hero.top, arrow: document.querySelector('.chapter-arrow')!.getBoundingClientRect().top - hero.top,
      // Serif glyph overhang can extend a few pixels beyond the CSS line box.
      fits: button.bottom <= hero.bottom && title.scrollHeight <= title.clientHeight + 4
        && focus.getBoundingClientRect().top >= focusRect.top - 1 && focus.getBoundingClientRect().bottom <= focusRect.bottom + 1,
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  });
}
try {
  await page.goto(base);
  await page.locator('.book-chapter').last().waitFor();
  const select = page.getByLabel('切换教材章节', { exact: true });
  const ids = await select.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  assert.equal(ids.length, 23);
  await select.selectOption(ids[0]);
  await page.waitForFunction(() => document.querySelector<HTMLElement>('.chapter-browser')?.style.getPropertyValue('--chapter-hero-height'));
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1536, 1586, 1250, 1080, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 1024 });
    // Wait for ResizeObserver and the scheduled measurement, rather than using a fixed delay.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const themeCount = [1536, 390].includes(width) ? 3 : 1;
    let acrossThemes: Awaited<ReturnType<typeof geometry>> | undefined;
    for (let themeIndex = 0; themeIndex < themeCount; themeIndex++) {
      const theme = await page.locator('html').getAttribute('data-theme');
      let reference: Awaited<ReturnType<typeof geometry>> | undefined;
      for (const id of ids) {
        await select.selectOption(id);
        const current = await geometry();
        assert.ok(current.hero <= heightLimits[width], `${width}/${theme}/${id}: card remains near its original height`);
        assert.ok(current.fits, `${width}/${theme}/${id}: full title, focus and button fit`);
        assert.equal(current.overflow, false, `${width}/${theme}/${id}: no horizontal overflow`);
        reference ||= current;
        for (const field of ['hero', 'browser', 'button', 'footer', 'modes', 'arrow'] as const) {
          assert.ok(Math.abs(current[field] - reference[field]) <= 1, `${width}/${theme}/${id}: stable ${field}: ${current[field]} vs ${reference[field]}`);
          if (acrossThemes) assert.ok(Math.abs(current[field] - acrossThemes[field]) <= 1, `${width}/${theme}: same geometry across themes`);
        }
        // Long topic names use ellipsis and must not increase the card height.
        const picker = page.getByLabel('切换知识主题', { exact: true });
        const value = await picker.locator('option').evaluateAll(options => [...options]
          .sort((a, b) => (b.textContent?.length || 0) - (a.textContent?.length || 0)).map(option => (option as HTMLOptionElement).value)[0]);
        await picker.selectOption(value);
        const scoped = await geometry();
        assert.ok(scoped.fits, `${width}/${theme}/${id}: long scope fits`);
        assert.deepEqual(scoped, current, `${width}/${theme}/${id}: long scope preserves geometry`);
      }
      acrossThemes ||= reference;
      results.push({ width, theme, chapters: ids.length, geometry: reference });
      console.log(JSON.stringify({ width, theme, chapters: ids.length, height: reference?.hero }));
      if ([1536, 390].includes(width)) {
        await select.selectOption('chapter-18');
        await page.waitForFunction(() => (document.querySelector('.chapter-illustration') as HTMLImageElement)?.naturalWidth > 0);
        await page.screenshot({ path: `${directory}/${theme}-${width}.png`, fullPage: false });
      }
      await page.getByRole('button', { name: /^切换主题/ }).click();
    }
    // The single-theme passes also cycle; reset to original for the next width.
    while (await page.locator('html').getAttribute('data-theme') !== 'default') {
      await page.getByRole('button', { name: /^切换主题/ }).click();
    }
  }
  assert.deepEqual(errors, []);
  writeFileSync(`${directory}/report.json`, JSON.stringify({ ok: true, results, errors }, null, 2));
  console.log(JSON.stringify({ ok: true, checks: results, errors }));
} catch (error) {
  await page.screenshot({ path: `${directory}/failure.png`, fullPage: true });
  throw error;
} finally {
  await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  store.close();
}
