import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';

// Always isolated: never initialize or change passwords on a running user site.
const store = new LearningStore(':memory:');
const legacy = store.createSession('旧学习记录', 'course-qa', 'food-nutrients');
const local = createApp(store), server = local.app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined, args: ['--no-proxy-server'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
const page = await context.newPage(), errors: string[] = [], checks: string[] = [];
page.setDefaultTimeout(20000); page.on('pageerror', e => errors.push(e.message));
const folder = 'artifacts/accounts-ui'; mkdirSync(folder, { recursive: true });
async function ready() { await page.getByRole('button', { name: '退出账号', exact: true }).waitFor(); await page.locator('.book-chapter').first().waitFor(); }
async function logout() { await page.getByRole('button', { name: '退出账号', exact: true }).click(); await page.locator('#account-username').waitFor(); }
async function login(username: string, password: string, forced = false) {
  await page.getByRole('tab', { name: '登录', exact: true }).click();
  await page.locator('#account-username').fill(username); await page.locator('#account-password').fill(password);
  await page.getByRole('button', { name: '登录学习', exact: true }).click();
  if (forced) await page.getByRole('button', { name: '保存并进入学习' }).waitFor(); else await ready();
}
async function register(username: string, nickname: string) {
  await page.getByRole('tab', { name: '注册', exact: true }).click();
  await page.locator('#account-username').fill(username); await page.locator('#account-nickname').fill(nickname);
  await page.locator('#account-password').fill('personal-password-29'); await page.locator('#account-confirm').fill('personal-password-29');
  await page.getByRole('button', { name: '注册并开始学习', exact: true }).click(); await ready();
}
try {
  await page.goto(base); await page.locator('#account-nickname').waitFor();
  assert.equal((await context.request.get(base + '/api/dashboard')).status(), 401);
  await page.locator('#account-username').fill('ui_owner'); await page.locator('#account-nickname').fill('测试管理员');
  await page.locator('#account-password').fill('owner-password-29'); await page.locator('#account-confirm').fill('owner-password-29');
  await page.getByRole('button', { name: '创建管理员并进入' }).click(); await ready();
  const adminDashboard = await (await context.request.get(base + '/api/dashboard')).json();
  assert.deepEqual(adminDashboard.sessions.map((s: {id: string}) => s.id), [legacy.id]); checks.push('本机初始化管理员继承旧记录');
  const cookie = (await context.cookies()).find(c => c.name === 'mindsprout_account')!;
  assert.ok(cookie.httpOnly); assert.equal(cookie.sameSite, 'Lax'); assert.ok(Math.abs(cookie.expires - Date.now()/1000 - 604800) < 120);
  await logout(); await register('ui_alice', '同学甲');
  assert.equal((await (await context.request.get(base + '/api/dashboard')).json()).sessions.length, 0);
  assert.equal((await context.request.get(base + `/api/sessions/${legacy.id}`)).status(), 404);
  assert.equal(await page.getByRole('button', { name: '账号管理', exact: true }).count(), 0);
  const aSession = await (await context.request.post(base + '/api/sessions', { data: { topic: '甲的私人记录' } })).json();
  await page.getByRole('button', { name: '打开我的账号' }).click();
  await page.getByRole('dialog', { name: '我的账号' }).getByLabel('显示昵称').fill('同学甲的新昵称');
  await page.getByRole('button', { name: '保存昵称' }).click(); await page.getByText('昵称已保存。', { exact: true }).waitFor();
  await page.keyboard.press('Escape'); checks.push('自行注册、空白空间、私有记录、昵称修改');
  await page.reload(); await ready();
  assert.equal((await (await context.request.get(base + '/api/auth/session')).json()).user.displayName, '同学甲的新昵称');
  await logout(); await register('ui_bob', '同学乙');
  assert.equal((await (await context.request.get(base + '/api/dashboard')).json()).sessions.length, 0);
  assert.equal((await context.request.get(base + `/api/sessions/${aSession.session.id}`)).status(), 404);
  checks.push('同浏览器切换账号不显示前一个账号的记录');
  await logout(); await login('ui_owner', 'owner-password-29');
  await page.getByRole('button', { name: '账号管理', exact: true }).click();
  const row = page.locator('.account-users article').filter({ hasText: 'ui_alice' });
  page.once('dialog', dialog => void dialog.accept()); await row.getByRole('button', { name: '禁用账号' }).click();
  await row.getByText('ui_alice · 已禁用', { exact: true }).waitFor();
  page.once('dialog', dialog => void dialog.accept()); await row.getByRole('button', { name: '恢复账号' }).click();
  await row.getByText('ui_alice · 正常', { exact: true }).waitFor();
  await row.getByRole('button', { name: '重置密码' }).click(); await page.getByLabel('临时密码', { exact: true }).fill('temporary-password-29');
  await page.getByRole('button', { name: '确认重置' }).click(); await page.getByText('ui_alice · 正常 · 待修改临时密码', { exact: true }).waitFor();
  await page.screenshot({ path: `${folder}/admin-desktop.png` });
  await page.keyboard.press('Escape'); await logout(); await login('ui_alice', 'temporary-password-29', true);
  assert.equal((await context.request.get(base + '/api/dashboard')).status(), 403);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('临时密码', { exact: true }).fill('temporary-password-29');
  await page.getByLabel('新密码', { exact: true }).fill('changed-password-29'); await page.getByLabel('确认新密码', { exact: true }).fill('changed-password-29');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: `${folder}/forced-password-mobile.png` });
  await page.getByRole('button', { name: '保存并进入学习' }).click(); await ready();
  assert.equal((await (await context.request.get(base + '/api/dashboard')).json()).sessions.length, 1);
  checks.push('管理员停用恢复和临时密码重置、手机强制改密保留学习记录');
  await page.reload(); await ready();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: `${folder}/learning-mobile.png` });
  await logout(); assert.equal((await context.request.get(base + '/api/dashboard')).status(), 401);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: `${folder}/login-mobile.png` });
  checks.push('7天HttpOnly登录、刷新恢复、退出保护接口、390px无横向溢出');
  assert.equal(await page.locator('#account-password').getAttribute('type'), 'password');
  await page.getByRole('tab', { name: '访客登录', exact: true }).click();
  const passphrase = page.getByLabel('访客暗号', { exact: true });
  assert.equal(await passphrase.getAttribute('type'), 'text');
  assert.equal(await passphrase.getAttribute('inputmode'), 'text');
  await passphrase.fill('神奇四侠');
  assert.equal(await passphrase.inputValue(), '神奇四侠');
  await page.screenshot({ path: `${folder}/guest-passphrase-mobile.png` });
  await page.getByRole('button', { name: '以访客身份进入', exact: true }).click(); await ready();
  assert.ok((await (await context.request.get(base + '/api/auth/session')).json()).user.guestExpiresAt > Date.now());
  assert.equal((await (await context.request.get(base + '/api/dashboard')).json()).sessions.length, 0);
  await logout();
  checks.push('手机尺寸下暗号使用普通文本框，中文填写与访客登录成功，账号密码保持遮罩');
  assert.deepEqual(errors, []);
  const report = { ok: true, checks, errors }; writeFileSync(`${folder}/report.json`, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  await browser.close(); local.speech.close(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve())); store.close();
}
