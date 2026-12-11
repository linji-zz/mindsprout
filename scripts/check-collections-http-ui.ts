import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { LearningStore } from '../server/store.ts';
import { createApp } from '../server/app.ts';

// A named HTTP origin reproduces the public NAT URL. Loopback origins would
// incorrectly provide secure-context APIs and conceal this regression.
const server = createServer();
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const base = `http://collections.test:${address.port}`;
process.env.ALLOWED_ORIGINS = base;
const store = new LearningStore(':memory:'), instance = createApp(store);
server.on('request', instance.app);
const user = await instance.accounts.initializeAdmin({ username: 'http_collection', password: 'http-collection-fixture-31', displayName: 'HTTP 兼容检查' });
store.runAsUser(user.id, () => {
  store.achievements.initialize();
  store.db.prepare('UPDATE collection_profiles SET balance=12000 WHERE user_id=?').run(user.id);
});
const executable = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(executable) ? executable : undefined,
  args: ['--host-resolver-rules=MAP collections.test 127.0.0.1', '--no-proxy-server'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: 'reduce' });
await context.addCookies([{ name: 'mindsprout_account', value: instance.accounts.issue(user.id), url: base, httpOnly: true, sameSite: 'Lax' }]);
const page = await context.newPage(), errors: string[] = [], requests: {kind:string;requestId:string}[] = [];
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => {
  if (request.url().endsWith('/api/collections/actions') && request.method() === 'POST') requests.push(request.postDataJSON());
});
const tab = async (name: string) => page.getByRole('navigation', { name: '成就与收藏栏目' }).getByRole('button', { name, exact: true }).click();
async function action(click: () => Promise<unknown>, kind: string) {
  const previous = requests.length;
  await click();
  // Fail quickly on the exact "click does nothing" symptom, before result waits.
  await assert.doesNotReject(() => page.waitForFunction(() => Boolean(document.querySelector('dialog[open] .collection-results, .collection-message[role=status]')), undefined, { timeout: 3000 }),
    `${kind} must produce a visible result; errors=${JSON.stringify(errors)}`);
  assert.equal(requests.length, previous + 1, `${kind} must send exactly one action request`);
  assert.equal(requests.at(-1)!.kind, kind);
  assert.match(requests.at(-1)!.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
}
try {
  await page.goto(base); await page.locator('.collection-home').waitFor();
  assert.deepEqual(await page.evaluate(() => ({ secure: isSecureContext, uuid: typeof crypto.randomUUID, random: typeof crypto.getRandomValues })),
    { secure: false, uuid: 'undefined', random: 'function' });
  await page.getByRole('button', { name: '逛逛成就与收藏' }).click();
  await tab('收藏商城');
  await page.getByRole('button', { name: '查看晨露叶环', exact: true }).click();
  await action(() => page.locator('dialog[open] .primary').click(), 'coins');
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.collection-wallet strong').innerText(), '11,900');
  await page.getByRole('button', { name: '关闭收藏提示' }).click();
  await tab('抽卡与盲盒');
  for (const [index, count] of [[0, 1], [1, 10]]) {
    await action(() => page.locator('.collection-draw-actions>button').nth(index).click(), 'draw');
    assert.equal(await page.locator('.collection-results>article').count(), count);
    await page.getByRole('button', { name: '关闭收藏弹窗', exact: true }).click();
  }
  await action(() => page.locator('.collection-box').first().getByRole('button').click(), 'box');
  assert.equal(await page.locator('.collection-results>article').count(), 1);
  const state = store.runAsUser(user.id, () => store.achievements.state());
  assert.equal(state.orders.length, 4);
  assert.equal(state.transactions.filter(entry => entry.amount < 0).length, 4);
  assert.equal(new Set(requests.map(request => request.requestId)).size, 4);
  await page.getByRole('button', { name: '关闭收藏弹窗', exact: true }).click();
  // The server commits, but its response is lost: retry must reuse the fallback
  // UUID and retrieve the first result without another order or debit.
  await page.route('**/api/collections/actions', async route => {
    const response = await route.fetch({ url: route.request().url().replace('collections.test', '127.0.0.1') });
    assert.equal(response.status(), 200);
    await route.abort('failed');
  }, { times: 1 });
  await page.locator('.collection-draw-actions>button').first().click();
  await page.getByRole('button', { name: '重试上次操作', exact: true }).waitFor();
  const committed = store.runAsUser(user.id, () => store.achievements.state());
  assert.equal(committed.orders.length, 5);
  await page.getByRole('button', { name: '重试上次操作', exact: true }).click();
  await page.locator('.collection-results').waitFor();
  assert.equal(requests.length, 6);
  assert.equal(requests[4].requestId, requests[5].requestId);
  const retried = store.runAsUser(user.id, () => store.achievements.state());
  assert.equal(retried.orders.length, committed.orders.length);
  assert.equal(retried.balance, committed.balance);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ origin: 'non-secure HTTP', checks: ['coin redemption', 'single draw', 'ten draw', 'blind box', 'four unique valid operation IDs', 'one order/debit per action', 'lost-response retry preserves operation ID and balance'], errors }, null, 2));
} finally {
  await context.close(); await browser.close(); instance.speech.close(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); store.close();
}
