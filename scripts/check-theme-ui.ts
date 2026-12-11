import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { loginBrowser } from './access-check.ts';

// Isolated accounts and in-memory records; no model calls or changes to personal learning data.
const store = new LearningStore(':memory:');
const { app } = createApp(store, new EvidenceLibrary());
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const context = await browser.newContext({ viewport: { width: 1536, height: 1024 }, locale: 'zh-CN', reducedMotion: 'reduce' });
const owner = await loginBrowser(context, base, { initialize: true });
const page = await context.newPage();
const errors: string[] = [], checks: string[] = [];
page.on('pageerror', error => errors.push(error.message));
const directory = 'artifacts/theme-ui';
mkdirSync(directory, { recursive: true });
const theme = (target = page) => target.locator('html').getAttribute('data-theme');
async function choose(name: string, id: string, target = page) {
  await target.getByRole('button', { name: '打开设置', exact: true }).click();
  await target.getByRole('button', { name: `${name}主题`, exact: true }).click();
  assert.equal(await theme(target), id);
  assert.equal(await target.getByRole('button', { name: `${name}主题`, exact: true }).getAttribute('aria-pressed'), 'true');
  await target.getByRole('button', { name: '完成', exact: true }).click();
}
async function navigate(name: string, target = page) {
  const menu = target.getByRole('button', { name: '打开导航', exact: true });
  if (await menu.isVisible()) await menu.click();
  await target.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name: name === '开始学习' ? '学习工作台' : name, exact: true }).click();
}
async function screenshot(name: string, target = page) {
  await target.evaluate(() => scrollTo(0, 0));
  assert.ok(await target.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: horizontal overflow`);
  await target.screenshot({ path: `${directory}/${name}.png` });
}
async function geometry(target: Page) {
  return target.evaluate(() => ['.sidebar', '.chapter-browser', '.chapter-hero', '.mode-grid', '.learning-panel'].map(selector => {
    const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
    return { selector, x, y, width, height };
  }));
}
try {
  const entry = await (await context.request.get(base)).text();
  assert.match(entry, /<html[^>]*data-theme="forest"/);
  await page.goto(base);
  await page.locator('.book-chapter').last().waitFor();
  assert.equal(await theme(), 'forest');
  assert.equal((await page.locator('.book-heading > .nutrition-art').evaluate(el => el.tagName)).toLowerCase(), 'img');
  await screenshot('forest-first-visit');
  checks.push('HTML 首屏与首次学习空间默认森林主题');
  await choose('原貌', 'default');
  await page.reload();
  await page.locator('.book-chapter').last().waitFor();
  assert.equal(await theme(), 'default');
  assert.ok((await page.locator('.book-heading > .nutrition-art').evaluate(el => el.tagName)).toLowerCase() === 'svg');
  await page.getByLabel('切换教材章节', { exact: true }).selectOption('food-nutrients');
  await page.locator('.chapter-hero').waitFor();
  const originalGeometry = await geometry(page);
  assert.match(await page.locator('.chapter-illustration').getAttribute('src') || '', /\.svg$/);
  await screenshot('default-desktop');
  checks.push('已保存的原貌偏好跨刷新保留，沿用原有插画');

  for (const [name, id] of [['森林', 'forest'], ['晨露', 'dew']]) {
    await choose(name, id);
    assert.deepEqual(await geometry(page), originalGeometry, `${name}: existing layout preserved`);
    await page.waitForFunction(() => {
      const image = document.querySelector<HTMLImageElement>('.chapter-illustration');
      return image?.complete && image.naturalWidth > 0 && /\/assets\/food-nutrients-\d+-[\w-]+\.webp$/.test(image.currentSrc);
    });
    await page.waitForFunction(() => (document.querySelector('.chapter-illustration') as HTMLImageElement)?.naturalWidth > 0);
    await screenshot(`${id}-desktop`);
    await page.getByRole('button', { name: '打开教材', exact: true }).click();
    const reader = page.getByRole('dialog');
    await reader.locator('.page-image-wrap img').waitFor();
    await page.waitForFunction(() => (document.querySelector('.page-image-wrap img') as HTMLImageElement)?.naturalWidth > 0);
    assert.equal(await theme(), id);
    await screenshot(`${id}-reader`);
    await reader.getByRole('button', { name: '关闭原文', exact: true }).click();
    await navigate('知识图谱');
    await page.locator('.knowledge-graph-panel').waitFor();
    assert.equal(await theme(), id);
    await screenshot(`${id}-graph`);
    for (const nav of ['学习计划', '复习中心', '笔记与收藏', '学习记录', '学习分析']) {
      await navigate(nav);
      assert.equal(await theme(), id);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    await navigate('开始学习');
    await page.locator('.chapter-hero').waitFor();
  }
  checks.push('森林与晨露保持现有布局，插画、教材阅读弹窗、图谱及各工作区均跟随主题');

  await page.getByRole('button', { name: /^切换主题/ }).click();
  assert.equal(await theme(), 'default');
  await page.getByRole('button', { name: /^切换主题/ }).click();
  assert.equal(await theme(), 'forest');
  await page.reload();
  await page.locator('.app-shell').waitFor();
  assert.equal(await theme(), 'forest');
  const secondTab = await context.newPage();
  await secondTab.goto(base);
  await secondTab.locator('.app-shell').waitFor();
  assert.equal(await theme(secondTab), 'forest');
  await choose('晨露', 'dew', secondTab);
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dew');
  await secondTab.close();
  await page.reload();
  await page.locator('.app-shell').waitFor();
  assert.equal(await theme(), 'dew');
  await navigate('开始学习');
  await page.locator('.chapter-hero').waitFor();
  checks.push('快捷切换、刷新记忆和同账号跨标签同步');

  for (const width of [1024, 768, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [name, id] of [['原貌', 'default'], ['森林', 'forest'], ['晨露', 'dew']]) {
      await choose(name, id);
      await screenshot(`${id}-${width}`);
      const switcher = await page.getByRole('button', { name: /^切换主题/ }).boundingBox();
      assert.ok(switcher && switcher.x >= 0 && switcher.x + switcher.width <= width, `${id} ${width}: switcher visible`);
    }
  }
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await page.getByRole('button', { name: '森林主题', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await theme(), 'forest');
  await screenshot('settings-mobile');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('button', { name: '打开设置', exact: true }).evaluate(el => el === document.activeElement), true);
  checks.push('320–1024 像素下三套主题无横向溢出，设置支持键盘操作并恢复焦点');

  await page.setViewportSize({ width: 1536, height: 1024 });
  await page.getByRole('button', { name: '退出账号', exact: true }).click();
  await page.locator('.access-page').waitFor();
  assert.equal(await theme(), 'forest');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#123e30');
  await screenshot('forest-login');
  const response = await context.request.post(base + '/api/auth/register', { data: { username: 'theme_second', password: 'isolated-theme-second-2026', displayName: '另一位学习者' } });
  assert.equal(response.status(), 201);
  await page.reload();
  await page.locator('.app-shell').waitFor();
  assert.equal(await theme(), 'forest');
  await choose('晨露', 'dew');
  await context.request.post(base + '/api/auth/logout', { data: {} });
  const login = await context.request.post(base + '/api/auth/login', { data: { username: 'check_owner', password: 'isolated-check-password-29' } });
  assert.equal(login.status(), 200);
  await page.reload();
  await page.locator('.app-shell').waitFor();
  assert.equal(await theme(), 'forest');
  await page.evaluate(id => localStorage.setItem(`mindsprout-user:${id}:appearance-theme`, 'unknown-theme'), owner.id);
  await page.reload();
  await page.locator('.app-shell').waitFor();
  assert.equal(await theme(), 'forest');
  await choose('晨露', 'dew');
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await page.getByRole('button', { name: '恢复默认设置', exact: true }).click();
  assert.equal(await theme(), 'forest');
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await page.reload();
  await page.locator('.app-shell').waitFor();
  assert.equal(await theme(), 'forest');
  checks.push('退出回到森林、账号偏好隔离、无效存储回退森林、恢复默认森林并持久化');

  const noStorage = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  await loginBrowser(noStorage, base, { initialize: true });
  await noStorage.addInitScript(() => {
    Storage.prototype.getItem = () => { throw new DOMException('Storage unavailable', 'SecurityError'); };
    Storage.prototype.setItem = () => { throw new DOMException('Storage unavailable', 'SecurityError'); };
  });
  const restricted = await noStorage.newPage();
  restricted.on('pageerror', error => errors.push(error.message));
  await restricted.goto(base);
  await restricted.locator('.app-shell').waitFor();
  assert.equal(await theme(restricted), 'forest');
  await choose('晨露', 'dew', restricted);
  await restricted.reload();
  await restricted.locator('.app-shell').waitFor();
  assert.equal(await theme(restricted), 'forest');
  await noStorage.close();
  checks.push('浏览器禁用存储时仍可切换，刷新后安全回到默认主题');

  if (process.env.CHECK_THEME_ASSETS === '1') {
    const expected = readdirSync('src/assets/chapters').filter(name => name.endsWith('.svg')).map(name => name.replace('.svg', '.png')).sort();
    const actual = readdirSync('public/illustrations/chapters').filter(name => name.endsWith('.png')).sort();
    assert.deepEqual(actual, expected);
    for (const filename of expected) {
      const png = readFileSync(`public/illustrations/chapters/${filename}`);
      assert.equal(png.subarray(1, 4).toString(), 'PNG');
      assert.equal(png[25], 6, `${filename}: RGBA transparent PNG`);
      const response = await page.request.get(`${base}/illustrations/chapters/${filename}`);
      assert.equal(response.status(), 200);
      assert.match(response.headers()['content-type'], /image\/png/);
      const alpha = await page.evaluate(async url => {
        const image = await createImageBitmap(await (await fetch(url)).blob());
        const canvas = document.createElement('canvas');
        canvas.width = image.width; canvas.height = image.height;
        const drawing = canvas.getContext('2d')!;
        drawing.drawImage(image, 0, 0);
        const corners = [[0, 0], [image.width - 1, 0], [0, image.height - 1], [image.width - 1, image.height - 1]];
        const alpha = corners.map(([x, y]) => drawing.getImageData(x, y, 1, 1).data[3]);
        image.close();
        return alpha;
      }, `${base}/illustrations/chapters/${filename}`);
      // Generated antialiasing may leave 1/255 alpha; reject any visible matte.
      assert.ok(alpha.every(value => value <= 2), `${filename}: transparent corners (${alpha.join(', ')})`);
    }
    checks.push('23 章原创透明插画均完整且可从构建产物访问');
  }
  assert.deepEqual(errors, []);
  writeFileSync(`${directory}/report.json`, JSON.stringify({ checks, errors }, null, 2));
  console.log(JSON.stringify({ checks, errors }, null, 2));
} finally {
  await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  store.close();
}
