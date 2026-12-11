import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import type { z } from 'zod';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { createApp } from '../server/app.ts';
import type { Mode, RunOptions } from '../shared/types.ts';

// Deterministic UI checks: no model calls and an isolated in-memory database.
const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
const chunk = library.index.chunks.find(c => c.usable && c.text.includes('组成蛋白质的基本单位是氨基'))!;
const citations = [{ sourceId: chunk.id, quote: chunk.text.slice(0, 90) }];
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
class StreamingFixture extends CourseAgent {
  override async run<T>(mode: Mode, _id: string, task: string, schema: z.ZodType<T>, _kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
    const startedAt = Date.now();
    const skill = { id: 'skill', kind: 'skill' as const, name: '课程答疑', startedAt, status: 'running' as const };
    options.onProgress?.({ type: 'step', step: skill });
    options.onProgress?.({ type: 'step', step: { id: 'tool', kind: 'tool', name: 'search_textbook', startedAt, status: 'completed', durationMs: 2 } });
    const paragraphs = Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 个学习要点：组成蛋白质的基本单位是氨基酸。`).join('\n\n');
    const draft = { title: '正在讲解蛋白质', blocks: [{ heading: '基本概念', text: '' }] };
    for (let i = 40; i < paragraphs.length + 40; i += 40) {
      if (options.signal?.aborted) throw new Error('fixture cancelled');
      draft.blocks[0].text = paragraphs.slice(0, i);
      options.onProgress?.({ type: 'draft', answer: structuredClone(draft) });
      await pause(100);
    }
    if (task.includes('失败')) throw new Error('PRIVATE_FIXTURE_ERROR');
    if (task.includes('修正')) {
      options.onProgress?.({ type: 'reset', reason: 'repairing' });
      await pause(800);
      draft.title = '已修正的草稿';
      options.onProgress?.({ type: 'draft', answer: draft });
      await pause(500);
    }
    options.onProgress?.({ type: 'verifying' }); await pause(250);
    const steps = [{ ...skill, status: 'completed' as const, durationMs: Date.now() - startedAt }];
    return { output: schema.parse({ kind: 'answer', title: '蛋白质的基本单位', insufficient: false,
      blocks: [{ heading: '基本概念', text: paragraphs, citations }] }), sources: library.validate(citations),
      trace: { skill: mode, tools: ['search_textbook'], evidenceIds: [chunk.id], durationMs: Date.now() - startedAt, steps } };
  }
}
const { app } = createApp(store, library, new StreamingFixture(library, store));
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const candidate = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(candidate) ? candidate : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 800 }, locale: 'zh-CN' });
await loginBrowser(context, base, { initialize: true });
const page = await context.newPage();
const errors: string[] = [], checks: string[] = [];
page.on('pageerror', error => errors.push(error.message));
async function send(text: string) {
  await page.getByRole('textbox', { name: '学习问题' }).fill(text);
  await page.getByRole('button', { name: '发送学习问题' }).click();
  await page.locator('.live-answer').waitFor();
}
try {
  await page.goto(base); await page.getByRole('button', { name: '学习工作台', exact: true }).click(); await page.getByLabel('切换教材章节').selectOption('food-nutrients'); await page.locator('.mode-card').last().waitFor();
  await send('解释基本单位');
  await page.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 350);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => window.scrollY < 10 && document.querySelector('.return-to-latest'));
  const before = await page.locator('.live-answer').innerText();
  await page.waitForFunction(length => (document.querySelector('.live-answer')?.textContent?.length || 0) > length, before.length);
  assert.ok(await page.evaluate(() => window.scrollY < 10), '正文增长不抢夺向上阅读的位置');
  await page.getByRole('button', { name: '回到最新内容' }).click();
  await page.locator('.message:not(.live-answer) .answer-content').waitFor();
  checks.push('流式文字持续增长；向上阅读停止跟随；回到最新内容');

  await send('修正草稿');
  await page.getByText('正在修正草稿，重新核对教材', { exact: true }).waitFor();
  assert.equal(await page.locator('.live-answer').count(), 0, '修正时先撤回旧草稿');
  await page.getByRole('heading', { name: '已修正的草稿' }).waitFor();
  await page.locator('.live-answer').waitFor({ state: 'detached' });
  checks.push('校验重试撤回旧草稿并替换，最终显示核验结果');

  await send('失败场景');
  await page.locator('.error-banner').waitFor();
  assert.equal(await page.locator('.live-answer').count(), 0);
  assert.equal(await page.locator('.learning-activity.has-failed').count(), 1);
  assert.ok(!(await page.locator('body').innerText()).includes('PRIVATE_FIXTURE_ERROR'));
  checks.push('失败清除草稿、保留失败步骤，内部错误不外泄');

  await send('停止场景');
  await page.getByRole('button', { name: '停止生成' }).click();
  await page.getByText('已停止本次生成，学习记录已保留。', { exact: true }).waitFor();
  assert.equal(await page.locator('.live-answer').count(), 0);
  checks.push('主动停止释放实时连接并撤回未核验内容');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '开始新的学习' }).click();
  assert.equal(await page.locator('.mode-card').first().evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.getByRole('button', { name: '打开教材', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('button', { name: '打开教材', exact: true }).evaluate(el => el === document.activeElement), true);
  checks.push('减少动态效果、教材弹窗键盘关闭与焦点恢复');

  await page.setViewportSize({ width: 390, height: 844 });
  await send('手机上的流式正文');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  mkdirSync('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/stream-mobile.png', fullPage: true, animations: 'disabled' });
  await page.locator('.live-answer').waitFor({ state: 'detached' });
  checks.push('390px下流式面板与正文不产生横向溢出');
  assert.deepEqual(errors, []);
  writeFileSync('artifacts/streaming-ui-check.json', JSON.stringify({ passed: true, checks, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, checks, errors }));
} finally { await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
