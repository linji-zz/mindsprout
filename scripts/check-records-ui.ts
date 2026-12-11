import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';

const store = new LearningStore(':memory:'), library = new EvidenceLibrary();
const first = store.createSession('蛋白质', 'course-qa', 'food-nutrients');
store.addMessage(first.id, { role: 'user', mode: 'course-qa', text: '对话专属搜索词：氨基酸代谢' });
const quiz = store.createQuiz(first.id, '蛋白质小测', Array.from({ length: 5 }, () => ({ type: 'short' as const, topic: '蛋白质', prompt: '解释氨基酸的作用', answer: '氨基酸', rubric: ['基本单位'], explanation: '', citations: [] })));
store.addMessage(first.id, { role: 'assistant', mode: 'self-test', text: '请完成小测', quizId: quiz });
const question = store.quizzes(first.id)[0].questions[0];
store.beginAttempt(question.id, '不知道');
store.completeAttempt(question.id, { kind: 'feedback', verdict: 'incorrect', score: 0, blocks: [], possibleCause: '', followUp: '', nextPractice: '复习蛋白质' }, [], { skill: 'error-diagnosis', tools: [], evidenceIds: [], durationMs: 0 });
const second = store.createSession('脂肪', 'course-qa', 'food-nutrients');
const third = store.createSession('临床评估', 'course-qa', 'chapter-03');
const fourth = store.createSession('膳食评估', 'course-qa', 'chapter-03');
store.visit('food-nutrients', '', '蛋白质');
const { app } = createApp(store, library);
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', reducedMotion: 'reduce' });
await loginBrowser(page.context(), base, { initialize: true });
const errors: string[] = [], checks: string[] = [];
page.on('pageerror', error => errors.push(error.message));
const artifacts = 'artifacts/records-ui'; mkdirSync(artifacts, { recursive: true });
async function records() {
  await page.locator('.topbar').waitFor();
  const toggle = page.getByRole('button', { name: '打开导航', exact: true });
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await page.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name: '学习记录', exact: true }).click();
  await page.getByLabel('搜索学习记录').waitFor();
}
async function count(expected: number) { await page.waitForFunction(n => document.querySelectorAll('.record-card').length === n, expected); }
async function actions(title: string) { await page.getByRole('button', { name: `记录操作：${title}`, exact: true }).click(); }
async function screenshot(name: string) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: horizontal overflow`);
  await page.screenshot({ path: `${artifacts}/${name}.png`, fullPage: ['records-desktop', 'records-mobile'].includes(name) });
}
try {
  await page.goto(base); await page.locator('.book-chapter').last().waitFor();
  await records(); await count(4);
  assert.deepEqual(await page.locator('.lr-metric>strong').allTextContents(), ['4条', '2章', '2种', '1条']);
  assert.equal(await page.locator('.lr-resume').count(), 1);
  await page.getByLabel('学习记录教学方式').selectOption('self-test'); await count(1);
  assert.equal(await page.locator('.lr-metric>strong').first().innerText(), '1条');
  await page.getByLabel('学习记录练习状态').selectOption('completed'); await count(0);
  await page.getByLabel('学习记录练习状态').selectOption('unanswered'); await count(1);
  await page.getByLabel('学习记录练习状态').selectOption('all'); await page.getByLabel('学习记录教学方式').selectOption(''); await count(4);
  checks.push('概览与筛选范围一致；记录含自测时可按自测筛选；无题记录不计为评分完成');
  await page.getByLabel('搜索学习记录').fill('氨基酸代谢'); await count(1);
  assert.equal(await page.locator('.record-copy strong').innerText(), first.title);
  await page.getByLabel('学习记录章节筛选').selectOption('chapter-03'); await count(0);
  await page.getByText('没有符合条件的学习记录', { exact: true }).waitFor();
  await page.getByLabel('学习记录章节筛选').selectOption(''); await count(1);
  await page.getByLabel('搜索学习记录').fill(''); await count(4);
  checks.push('对话正文搜索与章节筛选叠加，无匹配空状态');

  const activityTimestamp = store.getSession(first.id).updatedAt;
  await actions(first.title);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('button', { name: `记录操作：${first.title}`, exact: true }).getAttribute('aria-expanded'), 'false');
  await actions(first.title);
  await page.getByRole('button', { name: `重命名记录：${first.title}`, exact: true }).click();
  const rename = page.getByRole('dialog', { name: '重命名学习记录' });
  await rename.getByLabel('学习记录名称').fill('   ');
  assert.ok(await rename.getByRole('button', { name: '保存名称', exact: true }).isDisabled());
  await rename.getByLabel('学习记录名称').fill('字'.repeat(81));
  assert.ok(await rename.getByRole('button', { name: '保存名称', exact: true }).isDisabled());
  await rename.getByLabel('学习记录名称').fill('  我的蛋白质复习笔记  ');
  await rename.getByRole('button', { name: '保存名称', exact: true }).click();
  await rename.waitFor({ state: 'hidden' });
  await page.locator('.record-copy strong').filter({ hasText: '我的蛋白质复习笔记' }).waitFor();
  assert.equal(store.getSession(first.id).updatedAt, activityTimestamp);
  await page.getByLabel('搜索学习记录').fill('我的蛋白质'); await count(1);
  await page.getByLabel('搜索学习记录').fill(''); await count(4);
  await screenshot('records-desktop');
  checks.push('重命名校验、去空格、名称搜索及桌面布局');

  await page.getByRole('button', { name: '管理记录', exact: true }).click();
  await page.getByLabel('全选当前筛选结果').check();
  await page.getByText('已选 4 条', { exact: true }).waitFor();
  await page.getByLabel('学习记录章节筛选').selectOption('chapter-03'); await count(2);
  await page.getByText('已选 0 条', { exact: true }).waitFor();
  await page.getByLabel('全选当前筛选结果').check();
  await page.getByLabel('搜索学习记录').fill('临床评估'); await count(1);
  await page.getByText('已选 0 条', { exact: true }).waitFor();
  await page.getByLabel('搜索学习记录').fill(''); await count(2);
  await page.getByLabel('全选当前筛选结果').check();
  await page.getByRole('button', { name: '删除所选', exact: true }).click();
  let deletion = page.getByRole('dialog');
  await deletion.getByText('以下内容将一并删除，且无法恢复：', { exact: true }).waitFor();
  await deletion.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(store.listSessions().length, 4);
  await page.getByRole('button', { name: '删除所选', exact: true }).click();
  deletion = page.getByRole('dialog');
  await deletion.getByRole('button', { name: '确认删除', exact: true }).click();
  await deletion.waitFor({ state: 'hidden' }); await count(0);
  assert.throws(() => store.getSession(third.id)); assert.throws(() => store.getSession(fourth.id));
  assert.equal(store.getSession(first.id).id, first.id); assert.equal(store.getSession(second.id).id, second.id);
  checks.push('管理模式、全选当前结果、筛选和搜索清空选择、取消及确认批量删除');

  await page.getByLabel('学习记录章节筛选').selectOption(''); await count(2);
  await page.getByRole('button', { name: '完成管理', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.record-card').filter({ hasText: '我的蛋白质复习笔记' }).locator('.record-open').click();
  await page.locator('.conversation-header').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-session`)), first.id);
  await records(); await count(2);
  await screenshot('records-mobile');
  await actions('我的蛋白质复习笔记');
  await page.getByRole('button', { name: '删除记录：我的蛋白质复习笔记', exact: true }).click();
  deletion = page.getByRole('dialog');
  await deletion.getByText('1 次作答，其中 1 道待复习错题', { exact: true }).waitFor();
  await screenshot('delete-mobile');
  await deletion.getByRole('button', { name: '确认删除', exact: true }).click();
  await deletion.waitFor({ state: 'hidden' }); await count(1);
  assert.equal(await page.evaluate(() => localStorage.getItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-session`)), null);
  assert.equal(store.progress().answered, 0); assert.equal(store.wrongQuestions().length, 0);
  assert.equal(store.visits().length, 1);
  assert.deepEqual(await page.locator('.lr-metric>strong').allTextContents(), ['1条', '1章', '0种', '0条']);
  checks.push('手机单条删除预览、统计和错题更新，清理当前记录恢复标记，保留浏览足迹');

  await page.evaluate(id => { localStorage.setItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-session`, id); localStorage.setItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-view`, 'learn'); }, first.id);
  await page.reload();
  await page.getByLabel('搜索学习记录').waitFor(); await count(1);
  assert.equal(await page.evaluate(() => localStorage.getItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-session`)), null);
  await page.reload(); await page.locator('.book-chapter').last().waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);
  checks.push('失效记录恢复容错，清理后刷新不再重复报错');
  for (let i = 0; i < 13; i++) { const session = store.createSession(`分页演示 ${String(i + 1).padStart(2, '0')}`, 'key-points'); store.addMessage(session.id, { role: 'assistant', mode: 'key-points', text: `真实摘要内容：第 ${i + 1} 次概念梳理。` }); }
  await page.reload(); await records(); await count(12);
  await page.getByLabel('搜索学习记录').fill('分页演示'); await count(12);
  await page.getByRole('button', { name: '下一页', exact: true }).click(); await count(1);
  await page.getByText('第 2 / 2 页 · 共 13 条', { exact: true }).waitFor();
  await page.getByLabel('学习记录教学方式').selectOption('course-qa'); await count(0);
  await page.getByLabel('学习记录教学方式').selectOption('key-points'); await count(12);
  assert.match(await page.locator('.lr-preview').first().innerText(), /真实摘要内容/);
  assert.equal(await page.locator('.lr-date-group').count(), 1);
  await screenshot('records-pagination-mobile');
  checks.push('每页12条分页、全文搜索与教学方式叠加、筛选重置页码、真实摘要及日期分组');
  assert.deepEqual(errors, []);
  writeFileSync(`${artifacts}/report.json`, JSON.stringify({ ok: true, checks, errors, realModel: false, isolatedLearningRecords: true }, null, 2));
  console.log(JSON.stringify({ ok: true, checks, errors }));
} catch (error) { await page.screenshot({ path: `${artifacts}/failure.png`, fullPage: true }); throw error; }
finally { await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
