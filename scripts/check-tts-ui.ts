import { loginBrowser, checkFetch as fetch } from './access-check.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import type { z } from 'zod';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { SpeechService } from '../server/speech.ts';
import { createApp } from '../server/app.ts';
import type { Mode, PrivateQuestion, RunOptions } from '../shared/types.ts';

// Real browser audio decoding and playback with deterministic WAVs; no paid API calls.
const directory = await mkdtemp(path.join(os.tmpdir(), 'piforlearn-tts-ui-'));
const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
let calls = 0, streamCalls = 0, release = () => {}, releaseStream = () => {}, holdStream = true, streamFinished = 0;
const wav = Buffer.alloc(44 + 24000 * 2 * 5);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
const speech = new SpeechService(directory, async () => { calls++; return wav; }, async function* (_text, signal) {
  streamCalls++;
  yield wav.subarray(44, 44 + 96000);
  if (holdStream) await new Promise<void>((resolve, reject) => { releaseStream = resolve; signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }); });
  signal.throwIfAborted(); yield wav.subarray(44 + 96000); streamFinished++;
});
class Fixture extends CourseAgent {
  override async run<T>(mode: Mode, _id: string, task: string, schema: z.ZodType<T>, kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
    options.onProgress?.({ type: 'draft', answer: { title: '未核验草稿', blocks: [{ heading: '草稿', text: '不要朗读这段草稿' }] } });
    await new Promise<void>(resolve => { release = resolve; options.signal?.addEventListener('abort', () => resolve(), { once: true }); });
    if (task.includes('模拟失败')) throw new Error('PRIVATE_FAILURE');
    const output = kind === 'feedback' ? { kind: 'feedback', verdict: 'correct', score: 1,
      blocks: [{ heading: '教材反馈', text: '请结合教材复习。', citations: [{ sourceId: chunk.id, quote: chunk.text.slice(0, 80) }] }], possibleCause: '', followUp: '能举例吗？', nextPractice: '继续学习' }
      : { kind: 'answer', title: '正式教学回复', insufficient: true, blocks: [], notice: '当前教材依据不足，请补充具体问题。' };
    return { output: schema.parse(output), sources: [], trace: { skill: mode, tools: [], evidenceIds: [], durationMs: 1 } };
  }
}
const chunk = library.index.chunks.find(c => c.usable)!;
const session = store.createSession('蛋白质', 'course-qa', 'food-nutrients');
const first = store.addMessage(session.id, { role: 'assistant', mode: 'course-qa', text: '', answer: { kind: 'answer', title: '蛋白质讲解', insufficient: false,
  blocks: [{ heading: '基本概念', text: '组成蛋白质的基本单位是氨基酸。'.repeat(100), citations: [] }] } });
const second = store.addMessage(session.id, { role: 'assistant', mode: 'key-points', text: '', answer: { kind: 'answer', title: '营养学重点', insufficient: true, blocks: [], notice: '请结合教材理解。' } });
const quizSession = store.createSession('蛋白质', 'self-test', 'food-nutrients');
const quizId = store.createQuiz(quizSession.id, '概念自测', Array.from({ length: 5 }, () => ({ type: 'short', topic: '蛋白质', prompt: '请解释组成蛋白质的基本单位。', answer: '氨基酸', rubric: ['氨基酸'], explanation: '依据教材理解。', citations: [{ sourceId: chunk.id, quote: chunk.text.slice(0, 80) }] } as PrivateQuestion)));
store.addMessage(quizSession.id, { role: 'assistant', mode: 'self-test', text: '开始自测', quizId });
const { app } = createApp(store, library, new Fixture(library, store), undefined, undefined, undefined, speech);
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const candidate = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: existsSync(candidate) ? candidate : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
await loginBrowser(context, base, { initialize: true });
await context.addInitScript(() => {
  const create = AudioContext.prototype.createBufferSource;
  AudioContext.prototype.createBufferSource = function() {
    (window as any).__lastContext = this;
    const source = create.call(this), start = source.start.bind(source);
    source.start = (...args: Parameters<typeof start>) => { (window as any).__pcmStarts = ((window as any).__pcmStarts || 0) + 1; start(...args); };
    return source;
  };
  const original = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function() { (window as any).__lastAudio = this; return original.call(this); };
});
const page = await context.newPage(), checks: string[] = [], errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
let requests = 0; const audioBodies: any[] = [];
page.on('request', req => { if (req.url().endsWith('/speech/audio')) { requests++; audioBodies.push(req.postDataJSON()); } });
const control = (id: string) => page.locator(`[data-speech-id="${id}"]`);
async function restore(id: string) {
  await page.evaluate(id => { localStorage.setItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-view`, 'learn'); localStorage.setItem(`mindsprout-user:${(window as unknown as { __checkAccountId: string }).__checkAccountId}:zhiyang-session`, id); }, id);
  await page.reload(); await page.locator('.conversation-header').waitFor();
}
async function start(id: string) { await control(id).getByRole('button', { name: /^(朗读|重新朗读)$/ }).click(); await control(id).getByRole('button', { name: '暂停朗读', exact: true }).waitFor(); }
async function openSettings() { await page.getByRole('button', { name: '打开设置', exact: true }).click(); await page.getByRole('dialog', { name: '设置', exact: true }).waitFor(); }
async function closeSettings() { await page.getByRole('button', { name: '完成', exact: true }).click(); }
async function stop() { await page.getByRole('button', { name: '停止朗读', exact: true }).click(); }
try {
  await page.goto(base); await restore(session.id);
  assert.equal(await page.locator('.speech-settings,.speech-current').count(), 0);
  assert.equal(await page.getByLabel('自动朗读新回复').count(), 0);
  await openSettings();
  assert.equal(await page.getByLabel('自动朗读新回复').isChecked(), false);
  assert.equal(await page.getByLabel('流式输出', { exact: true }).isChecked(), true);
  assert.equal(await page.getByLabel('朗读音色').inputValue(), '茉莉');
  assert.equal(await page.getByLabel('朗读倍速').inputValue(), '1');
  assert.equal(await page.getByRole('dialog').getByRole('button', { name: /停止|暂停|继续/ }).count(), 0);
  await page.keyboard.press('Shift+Tab'); assert.equal(await page.getByRole('button', { name: '完成', exact: true }).evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Tab'); assert.equal(await page.getByRole('button', { name: '关闭设置' }).evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Escape'); assert.equal(await page.getByRole('button', { name: '打开设置' }).evaluate(el => el === document.activeElement), true);
  await openSettings(); await page.getByLabel('朗读音色').selectOption('白桦'); await page.getByLabel('朗读倍速').selectOption('1.5');
  await mkdir('artifacts', { recursive: true }); await page.screenshot({ path: 'artifacts/settings-desktop.png' }); await closeSettings();
  checks.push('设置集中到齿轮抽屉；默认流式开启；面板不含播放状态或控制；键盘焦点约束与返回');

  await start(first.id);
  assert.equal(streamFinished, 0); assert.ok(await page.evaluate(() => (window as any).__pcmStarts > 0));
  assert.equal(audioBodies[0].voice, '白桦'); assert.equal(audioBodies[0].streaming, true);
  await control(first.id).getByRole('button', { name: '暂停朗读', exact: true }).click();
  await page.waitForFunction(() => (window as any).__lastContext.state === 'suspended');
  await openSettings(); await page.getByLabel('朗读音色').selectOption('冰糖'); await page.getByLabel('流式输出', { exact: true }).uncheck(); await page.getByLabel('朗读倍速').selectOption('1.25'); await closeSettings();
  await control(first.id).getByRole('button', { name: '继续朗读', exact: true }).click();
  holdStream = false; releaseStream();
  await control(first.id).getByText('朗读完毕', { exact: true }).waitFor();
  assert.equal(streamCalls, 2); assert.ok(audioBodies.every(b => b.voice === '白桦' && b.streaming === true));
  checks.push('PCM首段在合成完成前实际播放；暂停继续及倍速；音色/模式修改从下次生效；长文分段完整播完');

  await start(second.id); assert.equal(audioBodies.at(-1).voice, '冰糖'); assert.equal(audioBodies.at(-1).streaming, false);
  assert.equal(await page.evaluate(() => (window as any).__lastAudio.playbackRate), 1.25);
  await control(second.id).getByRole('button', { name: '暂停朗读', exact: true }).click();
  assert.equal(await page.evaluate(() => (window as any).__lastAudio.paused), true);
  await control(second.id).getByRole('button', { name: '继续朗读', exact: true }).click(); await stop();
  const beforeReplay = calls; await start(second.id); assert.equal(calls, beforeReplay); await stop();
  const alignment = await control(second.id).evaluate(el => ({ right: el.lastElementChild!.getBoundingClientRect().right, text: el.closest('.message')!.querySelector('.answer-content')!.getBoundingClientRect().right }));
  assert.ok(Math.abs(alignment.right - alignment.text) < 1);
  checks.push('关闭流式使用WAV；暂停继续及缓存重播；播放按钮保持与回复右边缘对齐');

  await openSettings(); await page.getByLabel('朗读音色').selectOption('白桦'); await page.getByLabel('流式输出', { exact: true }).check(); await closeSettings();
  const beforeCache = streamCalls; await start(first.id); assert.equal(streamCalls, beforeCache);
  await page.getByLabel('切换教材章节').selectOption('chapter-01'); await page.waitForFunction(() => (window as any).__lastAudio.paused);
  checks.push('流式完成音频缓存可重播；切章停止');

  await restore(session.id); await openSettings(); await page.getByLabel('自动朗读新回复').check(); await page.getByLabel('流式输出', { exact: true }).uncheck(); await page.getByLabel('朗读倍速').selectOption('1.5'); await page.getByLabel('朗读音色').selectOption('苏打'); await closeSettings();
  const beforeRestore = requests; await page.reload(); await page.locator('.conversation-header').waitFor(); assert.equal(requests, beforeRestore);
  await openSettings(); assert.equal(await page.getByLabel('自动朗读新回复').isChecked(), true); assert.equal(await page.getByLabel('流式输出', { exact: true }).isChecked(), false);
  assert.equal(await page.getByLabel('朗读音色').inputValue(), '苏打'); assert.equal(await page.getByLabel('朗读倍速').inputValue(), '1.5'); await closeSettings();
  await page.getByRole('textbox', { name: '学习问题' }).fill('解释概念'); await page.getByRole('button', { name: '发送学习问题' }).click();
  await page.locator('.live-answer').waitFor(); assert.equal(requests, beforeRestore); release();
  await page.getByRole('button', { name: '暂停朗读', exact: true }).waitFor(); await stop();
  checks.push('四项偏好持久化；历史恢复静默；核验完成后自动朗读');
  const beforeFailure = requests;
  await page.getByRole('textbox', { name: '学习问题' }).fill('模拟失败'); await page.getByRole('button', { name: '发送学习问题' }).click();
  await page.locator('.live-answer').waitFor(); release(); await page.locator('.error-banner').waitFor(); assert.equal(requests, beforeFailure);

  await restore(quizSession.id); assert.equal(await page.locator('.speech-controls').count(), 0);
  await page.getByLabel('简答题回答').fill('氨基酸'); await page.getByRole('button', { name: '提交本题', exact: true }).click();
  await page.locator('.live-answer').waitFor(); release(); await page.getByRole('button', { name: '暂停朗读', exact: true }).waitFor();
  await page.getByRole('button', { name: '下一题', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '停止朗读', exact: true }).count(), 0); assert.equal(await page.evaluate(() => (window as any).__lastAudio.paused), true);
  checks.push('未作答题目不朗读；评分反馈可自动朗读；切换题目停止反馈');

  await restore(session.id);
  await page.route('**/speech/audio', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: '朗读服务暂不可用，请重试。' } }) }));
  await control(second.id).getByRole('button', { name: '朗读', exact: true }).click(); await control(second.id).getByRole('alert').waitFor();
  await page.unroute('**/speech/audio'); await start(second.id); await stop();
  await page.evaluate(() => { const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function() { HTMLMediaElement.prototype.play = play; return Promise.reject(new DOMException('Blocked', 'NotAllowedError')); }; });
  await control(second.id).getByRole('button', { name: '朗读', exact: true }).click(); await control(second.id).getByRole('button', { name: '继续朗读', exact: true }).waitFor();
  await control(second.id).getByRole('button', { name: '继续朗读', exact: true }).click(); await control(second.id).getByRole('button', { name: '暂停朗读', exact: true }).waitFor(); await stop();
  checks.push('失败重试与浏览器播放拦截恢复');

  await openSettings(); await page.getByLabel('流式输出', { exact: true }).check(); await closeSettings();
  await page.route('**/speech/audio', route => route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ type: 'audio', data: wav.subarray(44, 48044).toString('base64') })}\n\n` }));
  await control(second.id).getByRole('button', { name: '朗读', exact: true }).click(); await control(second.id).getByRole('alert').waitFor();
  assert.ok((await control(second.id).innerText()).includes('语音流已中断')); await page.unroute('**/speech/audio');
  checks.push('缺少完成事件的音频流停止并提示，不能假装播放成功');

  await page.setViewportSize({ width: 390, height: 844 }); await openSettings(); await page.getByRole('button', { name: '恢复默认设置' }).click();
  assert.equal(await page.getByLabel('自动朗读新回复').isChecked(), false); assert.equal(await page.getByLabel('流式输出', { exact: true }).isChecked(), true);
  assert.equal(await page.getByLabel('朗读音色').inputValue(), '茉莉'); assert.equal(await page.getByLabel('朗读倍速').inputValue(), '1');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: 'artifacts/settings-mobile.png' }); await closeSettings();
  assert.equal(await page.getByLabel('自动朗读新回复').count(), 0); checks.push('手机入口与设置抽屉无溢出；恢复默认正确');
  for (const prefix of ['tts-live', 'tts-stream-live']) if (existsSync(`artifacts/${prefix}.wav`)) {
    const audio = await readFile(`artifacts/${prefix}.wav`); await page.route(`**/${prefix}.wav`, route => route.fulfill({ contentType: 'audio/wav', body: audio }));
    const duration = await page.evaluate(url => new Promise<number>((resolve, reject) => { const audio = new Audio(url); audio.onloadedmetadata = () => resolve(audio.duration); audio.onerror = () => reject(new Error('WAV decode failed')); }), `/${prefix}.wav`);
    assert.ok(duration > 0); checks.push(`${prefix}真实MiMo音频解码通过（${duration.toFixed(2)}秒）`);
  }
  assert.deepEqual(errors, []); const report = { passed: true, checks, errors, synthesisCalls: calls, streamCalls };
  await writeFile('artifacts/tts-ui-report.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  release(); releaseStream(); await browser.close(); speech.close(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); await rm(directory, { recursive: true, force: true });
}
