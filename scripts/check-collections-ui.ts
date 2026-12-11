import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { LearningStore } from '../server/store.ts';
import { createApp } from '../server/app.ts';
import { collectibles, collectionThemes, achievementDefinitions, rarityWeights } from '../shared/achievements.ts';

const store = new LearningStore(':memory:'), instance = createApp(store);
const user = await instance.accounts.initializeAdmin({ username: 'collection_ui', password: 'collection-ui-check-30', displayName: '小芽的收藏家' });
store.runAsUser(user.id, () => {
  store.achievements.initialize(); store.db.prepare('UPDATE collection_profiles SET balance=12000 WHERE user_id=?').run(user.id);
});
const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string'); const base = `http://127.0.0.1:${address.port}`;
const executable = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(executable) ? executable : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, locale: 'zh-CN', reducedMotion: 'reduce' });
await context.addCookies([{ name: 'mindsprout_account', value: instance.accounts.issue(user.id), url: base, httpOnly: true, sameSite: 'Lax' }]);
const page = await context.newPage(), errors: string[] = [], checks: string[] = [];
page.on('pageerror', e => errors.push(e.message));
const output = path.resolve('artifacts/collection-assets/acceptance'); mkdirSync(output, { recursive: true });
async function loaded() {
  await page.locator('.collection-hub').waitFor();
  // Force lazy catalog images to load for a complete screenshot and validate all assets.
  await page.locator('.collection-hub img').evaluateAll(images => images.forEach(image => image.setAttribute('loading', 'eager')));
  await page.waitForFunction(() => [...document.querySelectorAll('.collection-hub img')].every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0));
}
async function tab(name: string) { await page.getByRole('navigation', { name: '成就与收藏栏目' }).getByRole('button', { name, exact: true }).click(); }
async function closeDialog() { await page.getByRole('button', { name: '关闭收藏弹窗', exact: true }).click(); }
try {
  await page.goto(base); await page.locator('.collection-home').waitFor();
  await page.screenshot({ path: path.join(output, 'desktop-home.png'), fullPage: false });
  await page.getByRole('button', { name: '逛逛成就与收藏' }).click(); await loaded();
  assert.equal(await page.locator('.achievement-card').count(), 12); assert.equal(await page.locator('.collection-showcase>button').count(), 6);
  await page.screenshot({ path: path.join(output, 'desktop-wall.png'), fullPage: true }); checks.push('twelve achievements and six showcase slots');
  await tab('收藏商城'); await loaded();
  assert.equal(await page.locator('.collection-card').count(), collectibles.length);
  for (const theme of collectionThemes) {
    await page.locator('.collection-filters select').first().selectOption(theme.id);
    assert.equal(await page.locator('.collection-card').count(), collectibles.filter(i => i.theme === theme.id).length);
  }
  await page.locator('.collection-filters select').first().selectOption('all');
  checks.push('all 62 collectibles and eight theme filters are available');
  await page.screenshot({ path: path.join(output, 'desktop-shop.png'), fullPage: true });
  await page.getByRole('button', { name: '查看晨露叶环', exact: true }).click();
  await page.locator('dialog[open] .primary').click(); await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.collection-wallet strong').innerText(), '11,900'); checks.push('coin redemption debits server balance');
  await tab('我的收藏'); await page.getByRole('button', { name: '装扮小芽', exact: true }).click();
  await page.locator('.collection-wardrobe .sprout-hat').waitFor(); assert.equal(await page.locator('.xiaoya-launcher .sprout-hat').count(), 1); checks.push('equipment synchronizes with floating assistant');
  await tab('收藏商城'); await page.getByRole('button', { name: '查看露珠种子', exact: true }).click();
  await page.getByRole('button', { name: '¥3 模拟购买指定物品 · 不扣款', exact: true }).click();
  assert.match(await page.locator('.collection-mock-warning').innerText(), /不会扣款/);
  await page.getByRole('button', { name: '确认模拟购买 ¥3', exact: true }).click(); await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.collection-wallet strong').innerText(), '11,900'); checks.push('mock purchase requires confirmation and does not debit coins');
  await tab('抽卡与盲盒'); await loaded();
  assert.equal(await page.locator('.collection-box').count(), collectionThemes.length);
  const starlight = page.locator('.collection-box').filter({ has: page.getByRole('heading', { name: '星河旅站', exact: true }) });
  assert.match(await starlight.innerText(), /已收集 0 \/ 10/);
  assert.equal(await starlight.locator('.collection-box-odds>span').count(), 10);
  await page.getByRole('button', { name: '查看完整奖池与概率' }).click();
  const pool = page.locator('.collection-pool>div');
  assert.equal(await pool.count(), collectibles.length);
  for (const [index, item] of collectibles.entries()) {
    const expected = (rarityWeights[item.rarity] / collectibles.filter(i => i.rarity === item.rarity).length).toFixed(2) + '%';
    assert.equal(await pool.nth(index).locator('b').innerText(), expected);
  }
  await closeDialog();
  checks.push('all eight blind boxes load artwork and pool probabilities use actual rarity counts');
  await page.screenshot({ path: path.join(output, 'desktop-draw.png'), fullPage: true });
  await page.locator('.collection-draw-actions>button').first().click(); await page.locator('.collection-results').waitFor();
  assert.equal(await page.locator('.collection-results>article').count(), 1); await closeDialog(); checks.push('single draw reveals server result');
  await page.locator('.collection-draw-actions>button').nth(1).click(); await page.locator('.collection-results').waitFor();
  assert.equal(await page.locator('.collection-results>article').count(), 10); await closeDialog(); checks.push('ten draw reveals ten server results');
  const ocean = page.locator('.collection-box').nth(2);
  // Earlier random draws may already have supplied part of the ocean series.
  for (let i = 0; i < 4 && await ocean.getByRole('button').isEnabled(); i++) {
    await ocean.getByRole('button').click(); await page.locator('.collection-results').waitFor(); await closeDialog();
  }
  assert.equal(await ocean.getByRole('button', { name: '已集齐' }).isDisabled(), true); checks.push('blind box completes theme without duplicates and then disables');
  for (let i = 0; i < 10 && await starlight.getByRole('button').isEnabled(); i++) {
    await starlight.getByRole('button').click(); await page.locator('.collection-results').waitFor(); await closeDialog();
  }
  assert.equal(await starlight.getByRole('button', { name: '已集齐' }).isDisabled(), true);
  assert.match(await starlight.innerText(), /已收集 10 \/ 10/);
  checks.push('new ten-item theme can be completed through its blind box');
  await tab('我的收藏');
  const oceanHat = page.locator('.collection-card').filter({ has: page.getByRole('heading', { name: '琉光护目镜', exact: true }) });
  await oceanHat.getByRole('button', { name: '装扮小芽', exact: true }).click();
  const oceanBackground = page.locator('.collection-card').filter({ has: page.getByRole('heading', { name: '琉光小工坊', exact: true }) });
  await oceanBackground.getByRole('button', { name: '装扮小芽', exact: true }).click();
  const oceanCompanion = page.locator('.collection-card').filter({ has: page.getByRole('heading', { name: '棱镜挂饰', exact: true }) });
  await oceanCompanion.getByRole('button', { name: '装扮小芽', exact: true }).click();
  await page.locator('.collection-wardrobe').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, 'desktop-wardrobe.png'), fullPage: false });
  await tab('成就墙'); await page.locator('.collection-showcase>button').first().click();
  await page.locator('.collection-showcase-options>button').filter({ hasText: '深海珍珠' }).click(); await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  await page.reload(); await loaded();
  assert.match(await page.locator('.collection-showcase>button').first().innerText(), /深海珍珠/); assert.equal(await page.locator('.xiaoya-launcher .sprout-hat').count(), 1); checks.push('equipment and showcase survive reload');
  // Exercise every new headband with the real account and equipment endpoint.
  store.runAsUser(user.id, () => {
    store.db.prepare('UPDATE collection_profiles SET balance=100000 WHERE user_id=?').run(user.id);
    const owned = new Set(store.achievements.state().inventory.map(i => i.itemId));
    for (const item of collectibles.slice(12).filter(i => i.slot === 'hat' || i.id === 'starlight-rocket-companion' || i.id === 'starlight-observatory-background')) {
      if (!owned.has(item.id)) store.achievements.action({ kind: 'coins', itemId: item.id, requestId: randomUUID() });
    }
  });
  await page.reload(); await loaded(); await tab('我的收藏');
  for (const item of collectibles.slice(12).filter(i => i.slot === 'hat')) {
    const card = page.locator('.collection-card').filter({ has: page.getByRole('heading', { name: item.name, exact: true }) });
    await card.getByRole('button', { name: '装扮小芽', exact: true }).click();
    await page.locator(`.collection-wardrobe .sprout-hat[data-item="${item.id}"]`).waitFor();
    const art = await page.locator('.collection-wardrobe .sprout-hat').evaluate((image: HTMLImageElement) => {
      const rect = image.getBoundingClientRect();
      return { width: rect.width, height: rect.height, loaded: image.complete && image.naturalWidth > 0 };
    });
    assert.ok(art.loaded && art.width > 30 && art.height > 20, item.id);
    assert.equal(await page.locator(`.xiaoya-launcher .sprout-hat[data-item="${item.id}"]`).count(), 1);
  }
  for (const name of ['迷你火箭', '星穹观测台', '星砂发箍']) {
    const card = page.locator('.collection-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
    await card.getByRole('button', { name: '装扮小芽', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.collection-equip-slot>button:disabled'));
  }
  await page.locator('.collection-wardrobe').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, 'desktop-new-wardrobe.png'), fullPage: false });
  checks.push('all twenty new headbands render and synchronize; new charm and background can be equipped');
  // Review all twenty actual dressing layers together without adding a product screen.
  await page.evaluate(async items => {
    const source = document.querySelector('.collection-wardrobe .sprout-dressing')!;
    const review = document.createElement('div'); review.id = 'collection-outfit-review';
    review.style.cssText = 'position:absolute;z-index:9999;left:0;top:0;width:1440px;padding:24px;box-sizing:border-box;background:#f8f6ef;display:grid;grid-template-columns:repeat(5,1fr);gap:18px';
    for (const hat of items.filter(i => i.slot === 'hat')) {
      const figure = document.createElement('figure'); figure.style.cssText = 'margin:0;text-align:center;color:#334735';
      const dressing = source.cloneNode(true) as HTMLElement;
      for (const slot of ['hat', 'companion', 'background']) {
        const item = slot === 'hat' ? hat : items.find(i => i.theme === hat.theme && i.slot === slot)!;
        const art = dressing.querySelector(`.sprout-${slot}`) as HTMLImageElement;
        art.src = item.image; art.dataset.item = item.id;
      }
      const caption = document.createElement('figcaption'); caption.textContent = hat.name;
      figure.append(dressing, caption); review.append(figure);
    }
    document.body.append(review);
    await Promise.all([...review.querySelectorAll('img')].map(image => image.decode()));
  }, collectibles.slice(12));
  await page.locator('#collection-outfit-review').screenshot({ path: path.join(output, 'all-new-outfits.png') });
  await page.evaluate(() => document.querySelector('#collection-outfit-review')!.remove());
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const name of ['成就墙', '收藏商城', '抽卡与盲盒', '我的收藏']) {
      await tab(name); await loaded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}px ${name} has no horizontal overflow`);
      if (width === 390) await page.screenshot({ path: path.join(output, `mobile-${name}.png`), fullPage: true });
    }
  }
  checks.push('all four tabs fit mobile, tablet and desktop widths');
  // Use a separate fixture account so motion/audio checks do not depend on earlier random draws.
  const motionUser = randomUUID();
  store.db.prepare('INSERT INTO account_users(id,username,display_name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)')
    .run(motionUser, `motion_${motionUser}`, '动效验收', 'fixture', 'user', new Date().toISOString());
  store.runAsUser(motionUser, () => {
    store.achievements.initialize();
    store.db.prepare('UPDATE collection_profiles SET balance=100000 WHERE user_id=?').run(motionUser);
    for (const item of collectibles.filter(item => item.theme === 'forest' && item.rarity !== 'legendary')) {
      store.achievements.action({ kind: 'coins', itemId: item.id, requestId: randomUUID() });
    }
  });
  await context.addCookies([{ name: 'mindsprout_account', value: instance.accounts.issue(motionUser), url: base, httpOnly: true, sameSite: 'Lax' }]);
  await page.addInitScript(() => {
    const probe = { started: 0, active: 0 };
    (window as typeof window & { collectionAudioProbe: typeof probe }).collectionAudioProbe = probe;
    const original = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function() {
      const oscillator = original.call(this), start = oscillator.start.bind(oscillator);
      oscillator.start = when => { probe.started++; probe.active++; start(when); };
      oscillator.addEventListener('ended', () => { probe.active--; });
      return oscillator;
    };
  });
  const audioProbe = () => page.evaluate(() => (window as typeof window & { collectionAudioProbe: { started: number; active: number } }).collectionAudioProbe);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload(); await page.locator('.collection-home').waitFor();
  await page.getByRole('button', { name: '逛逛成就与收藏' }).click(); await loaded(); await tab('抽卡与盲盒');
  assert.equal(await page.getByRole('button', { name: '声音已开启', exact: true }).getAttribute('aria-pressed'), 'true');
  let actions = 0;
  page.on('request', request => { if (request.url().endsWith('/api/collections/actions') && request.method() === 'POST') actions++; });
  const startTime = Date.now();
  await page.locator('.collection-draw-actions>button').first().click();
  await page.locator('.collection-ritual[data-stage=gather]').waitFor();
  assert.equal(await page.locator('.ritual-results').count(), 0, 'results stay hidden during gathering');
  await page.screenshot({ path: path.join(output, 'desktop-card-ritual.png') });
  await page.locator('.collection-ritual[data-stage=complete]').waitFor();
  assert.ok(Date.now() - startTime >= 2200 && Date.now() - startTime < 8000, 'single draw completes at its natural pace');
  assert.ok((await audioProbe()).started > 0, 'default-enabled sound plays on the first draw gesture');
  await closeDialog();
  checks.push('normal-motion single draw hides results then completes naturally; sound plays by default');

  await page.getByRole('button', { name: '声音已开启', exact: true }).click();
  await page.reload(); await loaded(); await tab('抽卡与盲盒');
  assert.equal(await page.getByRole('button', { name: '开启声音', exact: true }).getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: '开启声音', exact: true }).click();
  await page.getByRole('button', { name: '声音已开启', exact: true }).waitFor();
  assert.equal((await audioProbe()).started, 0, 'enabling sound alone does not start music');
  checks.push('explicit mute persists across reload and can be enabled again');
  await page.locator('.collection-draw-actions>button').nth(1).click();
  await page.waitForFunction(() => (window as typeof window & { collectionAudioProbe: { active: number } }).collectionAudioProbe.active > 0);
  await page.getByRole('button', { name: '加速播放', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '加速播放', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.locator('.ritual-results>article[data-revealed=true]').first().waitFor();
  assert.ok(await page.locator('.ritual-results>article[data-revealed=false]').count() > 0, 'ten draw reveals progressively');
  await page.screenshot({ path: path.join(output, 'desktop-ten-progress.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  const featured = await page.locator('.ritual-featured').evaluate(element => {
    const box = element.getBoundingClientRect(), dialog = element.closest('dialog')!.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, dialogTop: dialog.top, dialogBottom: dialog.bottom };
  });
  assert.ok(featured.top >= featured.dialogTop && featured.bottom <= featured.dialogBottom, 'mobile latest reward stays in the visible portion of the dialog');
  await page.screenshot({ path: path.join(output, 'mobile-ten-progress.png') });
  await page.getByRole('button', { name: '全部揭晓', exact: true }).click();
  await page.locator('.collection-ritual[data-stage=complete]').waitFor();
  assert.equal(await page.locator('.ritual-results>article[data-revealed=true]').count(), 10);
  await page.waitForFunction(() => (window as typeof window & { collectionAudioProbe: { active: number } }).collectionAudioProbe.active === 0);
  // Advancing the clock must not undo a skip or restart any notes.
  const notesAfterSkip = (await audioProbe()).started;
  await page.waitForTimeout(900);
  assert.equal(await page.locator('.collection-ritual').getAttribute('data-stage'), 'complete');
  assert.equal((await audioProbe()).started, notesAfterSkip);
  assert.equal(actions, 2, 'presentation controls do not send another draw request');
  await closeDialog();
  checks.push('opt-in uses real Web Audio; ten draw progresses, accelerates and skips without replay or extra charge');

  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.reload(); await loaded(); await tab('抽卡与盲盒');
  assert.equal(await page.getByRole('button', { name: '声音已开启', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.locator('.collection-draw-actions>button').first().click();
  await page.locator('.collection-ritual[data-stage=gather]').waitFor();
  assert.equal(await page.getByRole('button', { name: '加速播放', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.waitForFunction(() => (window as typeof window & { collectionAudioProbe: { active: number } }).collectionAudioProbe.active > 0);
  await closeDialog();
  await page.waitForFunction(() => (window as typeof window & { collectionAudioProbe: { active: number } }).collectionAudioProbe.active === 0);
  const notesAfterClose = (await audioProbe()).started;
  await page.waitForTimeout(900);
  assert.equal((await audioProbe()).started, notesAfterClose);
  checks.push('sound and repeat-play speed persist across reload; closing cancels music and scheduled reveals');

  await page.setViewportSize({ width: 390, height: 844 });
  const garden = page.locator('.collection-box').filter({ has: page.getByRole('heading', { name: '晨露花园', exact: true }) });
  await garden.getByRole('button').click();
  await page.locator('.collection-ritual[data-kind=box]').waitFor();
  await page.screenshot({ path: path.join(output, 'mobile-box-ritual.png') });
  await page.locator('.collection-ritual[data-stage=complete]').waitFor();
  await page.getByRole('region', { name: '晨露花园首次集齐', exact: true }).waitFor();
  assert.equal(await page.locator('.ritual-complete-gallery img').count(), 4);
  assert.equal(await page.locator('.ritual-results>article[data-rarity=legendary]').count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await page.locator('.collection-reveal-dialog').evaluate(dialog => dialog.scrollWidth > dialog.clientWidth), false);
  await page.screenshot({ path: path.join(output, 'mobile-theme-complete.png') });
  await closeDialog();
  await garden.getByRole('button', { name: '已集齐', exact: true }).waitFor();
  checks.push('mobile legendary blind box celebrates first theme completion with all four collectibles and no overflow');

  await page.locator('.collection-draw-actions>button').nth(1).click();
  await page.locator('.collection-ritual[data-stage=gather]').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.collection-ritual[data-stage=complete]').waitFor();
  assert.equal(await page.locator('.ritual-results>article[data-revealed=true]').count(), 10);
  await page.waitForFunction(() => (window as typeof window & { collectionAudioProbe: { active: number } }).collectionAudioProbe.active === 0);
  await closeDialog();
  await page.getByRole('button', { name: '声音已开启', exact: true }).click();
  const mutedNotes = (await audioProbe()).started;
  await page.locator('.collection-draw-actions>button').first().click();
  await page.locator('.collection-ritual[data-stage=complete]').waitFor();
  assert.equal((await audioProbe()).started, mutedNotes);
  await closeDialog();
  checks.push('changing reduced-motion preference completes immediately and silences playback; muting prevents new sound');
  for (const item of collectibles) assert.ok(existsSync(path.resolve('public', new URL(item.image, 'http://localhost').pathname.slice(1))), item.id);
  assert.deepEqual(errors, []);
  const assets = new Set([...collectibles, ...achievementDefinitions].map(i => i.image)).size;
  writeFileSync(path.join(output, 'report.json'), JSON.stringify({ checks, errors, assets, collectibles: collectibles.length, themes: collectionThemes.length }, null, 2));
  console.log(JSON.stringify({ checks, errors, output }, null, 2));
} finally { await context.close(); await browser.close(); instance.speech.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
