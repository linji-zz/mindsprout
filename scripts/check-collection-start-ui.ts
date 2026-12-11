import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { LearningStore } from '../server/store.ts';
import { createApp } from '../server/app.ts';

const store = new LearningStore(':memory:'), instance = createApp(store);
const user = await instance.accounts.initializeAdmin({ username: 'start_fixture', password: 'collection-start-fixture-31', displayName: '即时动效检查' });
store.runAsUser(user.id, () => {
  store.achievements.initialize(); store.db.prepare('UPDATE collection_profiles SET balance=12000 WHERE user_id=?').run(user.id);
});
const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string'); const base = `http://127.0.0.1:${address.port}`;
const executable = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(executable) ? executable : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: 'no-preference' });
await context.addCookies([{ name: 'mindsprout_account', value: instance.accounts.issue(user.id), url: base, httpOnly: true, sameSite: 'Lax' }]);
const page = await context.newPage(), errors: string[] = [], timings: {kind:string;firstFeedbackMs:number;responseMs:number}[] = [];
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  const probe = { click: 0, shown: 0, response: 0 };
  (window as typeof window & { startProbe: typeof probe }).startProbe = probe;
  document.addEventListener('click', event => {
    if ((event.target as Element)?.closest('.collection-draw-actions button, .collection-box button')) {
      probe.click = performance.now(); probe.shown = 0; probe.response = 0;
    }
  }, true);
  new MutationObserver(() => {
    if (probe.click && !probe.shown && document.querySelector('.collection-reveal-dialog[open]')) probe.shown = performance.now();
  }).observe(document, { subtree: true, attributes: true, childList: true });
  const original = window.fetch;
  window.fetch = async (...args) => {
    const response = await original(...args);
    if (String(args[0]).endsWith('/api/collections/actions')) probe.response = performance.now();
    return response;
  };
});
try {
  await page.goto(base); await page.locator('.collection-home').waitFor();
  await page.getByRole('button', { name: '逛逛成就与收藏' }).click();
  await page.getByRole('navigation', { name: '成就与收藏栏目' }).getByRole('button', { name: '抽卡与盲盒', exact: true }).click();
  await page.route('**/api/collections/actions', async route => {
    const response = await route.fetch();
    await new Promise(resolve => setTimeout(resolve, 1200));
    await route.fulfill({ response });
  });
  for (const [kind, selector] of [['draw', '.collection-draw-actions>button:first-child'], ['box', '.collection-box:first-child button']]) {
    await page.locator(selector).click();
    await page.locator('.collection-reveal-dialog[open]').waitFor();
    await page.locator('.collection-ritual[data-stage=complete]').waitFor();
    const timing = await page.evaluate(() => {
      const p = (window as typeof window & {startProbe:{click:number;shown:number;response:number}}).startProbe;
      return { firstFeedbackMs: Math.round(p.shown - p.click), responseMs: Math.round(p.response - p.click) };
    });
    timings.push({ kind, ...timing });
    await page.getByRole('button', { name: '关闭收藏弹窗', exact: true }).click();
  }
  const output = path.resolve('artifacts/collection-start-20261031'); mkdirSync(output, { recursive: true });
  writeFileSync(path.join(output, process.argv.includes('--measure') ? 'before.json' : 'after.json'), JSON.stringify({ timings, errors }, null, 2));
  console.log(JSON.stringify({ timings, errors }, null, 2));
  assert.deepEqual(errors, []);
  if (!process.argv.includes('--measure')) for (const timing of timings) assert.ok(timing.firstFeedbackMs < 250, `${timing.kind}: animation must appear within 250ms, actual ${timing.firstFeedbackMs}ms`);
} finally {
  await context.close(); await browser.close(); instance.speech.close(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); store.close();
}
