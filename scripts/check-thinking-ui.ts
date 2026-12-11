import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { createApp } from '../server/app.ts';
import type { Mode, RunOptions } from '../shared/types.ts';

// Gate real browser streaming against an isolated database, without model calls.
const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
class Fixture extends CourseAgent {
  calls: boolean[] = [];
  append = () => {};
  finishThinking = () => {};
  finishAnswer = () => {};
  override async run<T>(mode: Mode, _id: string, task: string, schema: z.ZodType<T>, _kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
    const enabled = options.thinking ?? true; this.calls.push(enabled);
    const segment = { id: randomUUID(), attempt: 1, startedAt: Date.now(), status: 'running' as const };
    if (enabled) options.onProgress?.({ type: 'thinking', segment, delta: '先核对教材原文，再确定讲解范围。' });
    this.append = () => { if (enabled) options.onProgress?.({ type: 'thinking', segment, delta: '\n补充思考：<script>并非网页脚本</script> 🌱' }); };
    await new Promise<void>(resolve => {
      this.finishThinking = resolve;
      options.signal?.addEventListener('abort', () => resolve(), { once: true });
    });
    options.signal?.throwIfAborted();
    if (enabled) options.onProgress?.({ type: 'thinking', segment: { ...segment, status: 'completed' }, delta: '' });
    options.onProgress?.({ type: 'thinking-status', enabled, status: 'answering' });
    options.onProgress?.({ type: 'draft', answer: { title: '正在整理回答', blocks: [{ heading: '教材范围', text: '依据当前教材说明。' }] } });
    await new Promise<void>(resolve => {
      this.finishAnswer = resolve;
      options.signal?.addEventListener('abort', () => resolve(), { once: true });
    });
    options.signal?.throwIfAborted();
    if (task.includes('失败')) throw new Error('PRIVATE_THINKING_FIXTURE_ERROR');
    return { output: schema.parse({ kind: 'answer', title: '教材范围', insufficient: true, blocks: [], notice: '当前教材依据不足。' }), sources: [],
      trace: { skill: mode, tools: [], evidenceIds: [], durationMs: 1 } };
  }
}
const fixture = new Fixture(library, store), { app, speech } = createApp(store, library, fixture);
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const candidate = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(candidate) ? candidate : undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
await loginBrowser(page.context(), `http://127.0.0.1:${address.port}`, { initialize: true });
const errors: string[] = [], checks: string[] = [];
page.on('pageerror', error => errors.push(error.message));
const live = page.locator('.live-run .model-thinking');
async function settings() { await page.getByRole('button', { name: '打开设置', exact: true }).click(); await page.getByRole('dialog', { name: '设置', exact: true }).waitFor(); }
async function send(text: string) {
  await page.getByRole('textbox', { name: '学习问题' }).fill(text);
  await page.getByRole('button', { name: '发送学习问题' }).click();
  await page.locator('.live-run').waitFor();
}
async function finish() {
  fixture.finishThinking(); await page.locator('.live-answer').waitFor(); fixture.finishAnswer();
  await page.locator('.live-run').waitFor({ state: 'detached' });
}
try {
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.getByRole('button', { name: '学习工作台', exact: true }).click();
  await page.getByLabel('切换教材章节').selectOption('food-nutrients');
  await page.locator('.mode-card').last().waitFor();
  await settings(); assert.equal(await page.getByRole('checkbox', { name: '模型思考', exact: true }).isChecked(), true);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await send('解释教材');
  await live.locator('.thinking-text').waitFor();
  assert.equal(await live.getAttribute('open'), '');
  await live.locator('summary').click(); fixture.append();
  await page.waitForFunction(() => document.querySelector('.live-run .thinking-text')?.textContent?.includes('补充思考'));
  assert.equal(await live.getAttribute('open'), null);
  await live.locator('summary').focus(); await page.keyboard.press('Enter');
  assert.equal(await live.getAttribute('open'), '');
  fixture.finishThinking(); await page.locator('.live-answer').waitFor();
  assert.equal(await live.getAttribute('open'), '', '手动展开在正文输出时保留');
  fixture.finishAnswer(); await page.locator('.live-run').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.message.assistant .model-thinking').last().getAttribute('open'), '');
  assert.equal(await page.locator('.thinking-text script').count(), 0);
  checks.push('思考增量、自动展开、手动折叠/键盘展开、完成后尊重手动选择、文本安全渲染');

  await page.reload(); await page.locator('.message.assistant .model-thinking').waitFor();
  assert.equal(await page.locator('.message.assistant .model-thinking').getAttribute('open'), null);
  await settings(); await page.getByRole('checkbox', { name: '模型思考', exact: true }).uncheck();
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await page.reload(); await page.getByRole('textbox', { name: '学习问题' }).waitFor();
  await settings(); assert.equal(await page.getByRole('checkbox', { name: '模型思考', exact: true }).isChecked(), false);
  await page.keyboard.press('Escape');
  await send('关闭思考后的问题'); await page.waitForFunction(() => document.querySelector('.live-run'));
  await finish();
  assert.deepEqual(fixture.calls, [true, false]);
  assert.equal(await page.locator('.message.assistant .model-thinking').count(), 1, '关闭思考不隐藏已有历史');
  checks.push('历史保存且刷新默认折叠；开关持久化并传到后端；关闭保留历史');

  await settings(); await page.getByRole('button', { name: '恢复默认设置', exact: true }).click();
  assert.equal(await page.getByRole('checkbox', { name: '模型思考', exact: true }).isChecked(), true);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await send('自动折叠'); await live.locator('.thinking-text').waitFor();
  assert.equal(await live.getAttribute('open'), '');
  fixture.finishThinking(); await page.locator('.live-answer').waitFor();
  assert.equal(await live.getAttribute('open'), null);
  fixture.finishAnswer(); await page.locator('.live-run').waitFor({ state: 'detached' });
  checks.push('恢复默认开启；未手动操作时正文开始自动折叠');

  await send('停止生成'); await live.locator('.thinking-text').waitFor();
  await page.getByRole('button', { name: '停止生成', exact: true }).click();
  await page.locator('.error-banner').waitFor();
  await page.reload(); await page.locator('.message.assistant .model-thinking').last().waitFor();
  assert.match(await page.locator('.message.assistant .model-thinking').last().innerText(), /已停止/);
  checks.push('主动停止后思考保留，刷新可恢复并显示已停止');

  await send('失败场景'); await live.locator('.thinking-text').waitFor();
  fixture.finishThinking(); await page.locator('.live-answer').waitFor(); fixture.finishAnswer();
  await page.locator('.error-banner').waitFor();
  await page.locator('.live-run').waitFor({ state: 'detached' });
  assert.match(await page.locator('.message.assistant .model-thinking').last().innerText(), /未完成/);
  checks.push('生成失败保存思考且不重复显示实时区域');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.message.assistant .model-thinking').last().locator('summary').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  mkdirSync('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/thinking-mobile.png', fullPage: true, animations: 'disabled' });
  checks.push('390px手机宽度无横向溢出');
  assert.deepEqual(errors, []);
  writeFileSync('artifacts/thinking-ui-check.json', JSON.stringify({ passed: true, checks, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, checks, errors }));
} finally {
  fixture.finishThinking(); fixture.finishAnswer(); await browser.close(); speech.close();
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); store.close();
}
