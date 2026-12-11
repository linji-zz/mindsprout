import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';

// Verify the rendered workbench across real reloads; never invoke a model.
const store = new LearningStore(':memory:'), { app, speech } = createApp(store, new EvidenceLibrary());
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const candidate = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(candidate) ? candidate : undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await loginBrowser(page.context(), `http://127.0.0.1:${address.port}`, { initialize: true });
const observations: unknown[] = [], errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
mkdirSync('artifacts', { recursive: true });
try {
  await page.goto(`http://127.0.0.1:${address.port}`);
  for (const { width, motion } of [
    { width: 1440, motion: 'no-preference' as const },
    { width: 1986, motion: 'no-preference' as const },
    { width: 1440, motion: 'reduce' as const },
  ]) {
  await page.setViewportSize({ width, height: 1000 });
  await page.emulateMedia({ reducedMotion: motion });
  for (let refresh = 0; refresh < 2; refresh++) {
    await page.reload();
    await page.locator('.book-chapter').first().waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const watermark = page.locator('.book-heading-watermark'); await watermark.waitFor({ state: 'attached' });
    const before = await watermark.evaluate(element => ({ opacity: getComputedStyle(element).opacity, animation: getComputedStyle(element).animationName }));
    // Advancing finite entrance animations reaches the exact post-animation state without a timing race.
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) if (Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))) animation.finish();
    });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const after = await watermark.evaluate(element => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      return { opacity: Number(style.opacity), visibility: style.visibility, display: style.display, color: style.color,
        visible: element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }), width: rect.width, height: rect.height,
        animation: style.animationName };
    });
    // DOM visibility misses text painted behind an ancestor's background. Compare the actual pixels.
    const rendered = await page.locator('.book-heading').screenshot({ path: 'artifacts/workbench-watermark.png', animations: 'disabled' });
    await watermark.evaluate(element => { element.style.visibility = 'hidden'; });
    const hidden = await page.locator('.book-heading').screenshot({ animations: 'disabled' });
    await watermark.evaluate(element => { element.style.removeProperty('visibility'); });
    const contributesPixels = !rendered.equals(hidden);
    observations.push({ width, motion, refresh, before, after, contributesPixels });
    console.log(JSON.stringify(observations.at(-1)));
    assert.ok(after.visible && after.opacity > 0 && after.width > 0 && after.height > 0 && contributesPixels,
      '刷新后入场动画结束，首页“知芽”装饰字应持续可见');
  }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator('.book-heading-watermark').isVisible(), false, '手机布局按设计隐藏装饰字');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  writeFileSync('artifacts/workbench-watermark-check.json', JSON.stringify({ passed: true, observations, errors }, null, 2));
} finally {
  await browser.close(); speech.close(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); store.close();
}
