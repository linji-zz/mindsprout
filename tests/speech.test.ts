import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { speechText, splitSpeech } from '../shared/speech.ts';
import { SpeechService, synthesizeMimo, synthesizeMimoStream, pcmWav } from '../server/speech.ts';
import { createApp, fetch } from './authenticated-app.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import type { Feedback, PrivateQuestion, SessionDetail } from '../shared/types.ts';

function wav() {
  const bytes = Buffer.alloc(44 + 48000);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(24000, 24); bytes.writeUInt32LE(48000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40); return bytes;
}
const feedback: Feedback = { kind: 'feedback', verdict: 'correct', score: 1, blocks: [{ heading: '概念', text: '解释正确', citations: [{ sourceId: 'PRIVATE_SOURCE', quote: 'PRIVATE_QUOTE' }] }], possibleCause: '', followUp: '如何应用？', nextPractice: '继续学习' };

test('MiMo音频流按任意UTF8/CRLF边界解码，必须完整结束；音色和PCM协议正确', async () => {
  const original = globalThis.fetch, previous = process.env.TTS_API_KEY;
  process.env.TTS_API_KEY = 'test-token';
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0]);
  const frame = `data: ${JSON.stringify({ choices: [{ delta: { content: '中文', audio: { data: pcm.toString('base64') } } }] })}\r\n\r\n`;
  let body: any;
  try {
    globalThis.fetch = async (_url, options) => {
      body = JSON.parse(String(options?.body));
      const bytes = new TextEncoder().encode(frame + 'data: [DONE]\r\n\r\n');
      return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7)); controller.close(); } }));
    };
    const chunks: Buffer[] = [];
    for await (const chunk of synthesizeMimoStream('中文', new AbortController().signal, '白桦')) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), pcm); assert.equal(body.stream, true); assert.equal(body.audio.format, 'pcm16'); assert.equal(body.audio.voice, '白桦');
    for (const ending of ['', 'data: {"choices":[{"finish_reason":"length"}]}\n\n', 'data: {"error":{"message":"PRIVATE_PROVIDER"}}\n\n']) {
      globalThis.fetch = async () => new Response(frame + ending);
      await assert.rejects(async () => { for await (const _ of synthesizeMimoStream('中文', new AbortController().signal)) { /* Drain. */ } }, error => error instanceof Error && !error.message.includes('PRIVATE'));
    }
  } finally { globalThis.fetch = original; if (previous === undefined) delete process.env.TTS_API_KEY; else process.env.TTS_API_KEY = previous; }
});

test('音频流首段先于合成完成送达，共享生成及跨模式缓存；音色隔离，失败/取消不缓存', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'piforlearn-stream-'));
  let calls = 0, release = () => {}, aborted = false, fail = false;
  const pcm = Buffer.alloc(2400);
  const service = new SpeechService(directory, async () => { throw new Error('不得重复生成WAV'); }, async function* (_text, signal) {
    calls++; yield pcm;
    await new Promise<void>((resolve, reject) => { release = resolve; signal.addEventListener('abort', () => { aborted = true; reject(new Error('cancelled')); }, { once: true }); });
    if (fail) throw new Error('PRIVATE_FAILURE');
    yield pcm;
  });
  const signal = new AbortController().signal;
  try {
    const stream = service.stream('内容', signal, '茉莉');
    assert.equal((await stream.next()).value?.type, 'audio');
    const replay = service.stream('内容', signal, '茉莉'); assert.equal((await replay.next()).value?.type, 'audio'); assert.equal(calls, 1);
    const wave = service.audio('内容', signal, '茉莉');
    release(); assert.equal((await stream.next()).value?.type, 'audio'); assert.equal((await stream.next()).done, true);
    await replay.return(undefined); assert.deepEqual(await wave, pcmWav(Buffer.concat([pcm, pcm])));
    const cached = service.stream('内容', signal, '茉莉'); assert.equal((await cached.next()).value?.type, 'cached'); await cached.return(undefined); assert.equal(calls, 1);
    const controller = new AbortController(), different = service.stream('内容', controller.signal, '冰糖');
    assert.equal((await different.next()).value?.type, 'audio'); assert.equal(calls, 2);
    const next = different.next(); controller.abort(); await assert.rejects(next); assert.equal(aborted, true);
    fail = true;
    const failed = service.stream('失败内容', signal, '白桦'); await failed.next(); release();
    await assert.rejects(failed.next(), /PRIVATE_FAILURE/);
    assert.equal((await readdir(directory)).filter(f => f.endsWith('.wav')).length, 1);
    fail = false;
    const retry = service.stream('失败内容', signal, '白桦'); await retry.next(); release(); await retry.next(); await retry.next();
    assert.equal(calls, 4);
  } finally { release(); service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('朗读仅提取正式公开教学内容；清理Markdown但保留数字、单位；分段不截断', () => {
  const store = new LearningStore(':memory:');
  try {
    const id = store.createSession().id;
    const message = store.addMessage(id, { role: 'assistant', mode: 'course-qa', text: 'PRIVATE_RAW', answer: { kind: 'answer', title: '学习蛋白质', insufficient: false,
      blocks: [{ heading: '定义', text: '**摄入量**为 1.2 g/kg。[概念](https://example.com)\n- 学习目标', citations: [{ sourceId: 'PRIVATE_SOURCE', quote: 'PRIVATE_QUOTE' }] }], notice: '请核对教材', checkQuestion: '理解了吗？' } });
    const text = speechText(store.detail(id), { kind: 'message', id: message.id });
    assert.ok(text.includes('摄入量为 1.2 g/kg。概念')); assert.ok(text.includes('理解了吗？'));
    assert.ok(!/PRIVATE|https|\*\*/.test(text));
    for (const item of [
      store.addMessage(id, { role: 'user', mode: 'course-qa', text: '不要朗读' }),
      store.addMessage(id, { role: 'assistant', mode: 'course-qa', text: '错误', error: true, answer: message.answer }),
      store.addMessage(id, { role: 'assistant', mode: 'course-qa', text: '任务', graphTask: { jobId: 'job', moduleId: 'food-nutrients' } }),
    ]) assert.equal(speechText(store.detail(id), { kind: 'message', id: item.id }), '');
    const long = '营养学🙂。'.repeat(900);
    const parts = splitSpeech(long);
    assert.ok(parts.length > 1); assert.ok(parts.every(p => Array.from(p).length <= 1200)); assert.equal(parts.join(''), long);
    const detail = { ...store.detail(id), quizzes: [{ id: 'quiz', title: '测验', createdAt: '', questions: [{ id: 'q', position: 1, type: 'short', topic: '', prompt: '题目', status: 'unanswered', expectedAnswer: 'PRIVATE_ANSWER', feedback }] }] } as SessionDetail;
    assert.equal(speechText(detail, { kind: 'feedback', id: 'q' }), '');
    detail.quizzes[0].questions[0].status = 'graded';
    assert.ok(speechText(detail, { kind: 'feedback', id: 'q' }).includes('参考答案：PRIVATE_ANSWER'));
    assert.ok(!speechText(detail, { kind: 'feedback', id: 'q' }).includes('PRIVATE_QUOTE'));
  } finally { store.close(); }
});

test('MiMo协议、上游错误脱敏、无效/截断音频拒绝', async () => {
  const original = globalThis.fetch, previousKey = process.env.TTS_API_KEY;
  process.env.TTS_API_KEY = 'test-token';
  try {
    let body: Record<string, any> = {};
    globalThis.fetch = async (_url, options) => { body = JSON.parse(String(options?.body)); return Response.json({ choices: [{ message: { audio: { data: wav().toString('base64') } } }] }); };
    assert.deepEqual(await synthesizeMimo('中文教学', new AbortController().signal), wav());
    assert.equal(body.model, 'mimo-v2.5-tts'); assert.equal(body.messages[1].role, 'assistant'); assert.equal(body.messages[1].content, '中文教学'); assert.equal(body.audio.voice, '茉莉'); assert.equal(body.audio.format, 'wav');
    for (const status of [401, 402, 429, 500]) {
      globalThis.fetch = async () => new Response('PRIVATE_KEY_OR_PROVIDER_ERROR', { status });
      await assert.rejects(synthesizeMimo('中文', new AbortController().signal), e => e instanceof Error && !e.message.includes('PRIVATE') && !e.message.includes('test-token'));
    }
    globalThis.fetch = async () => Response.json({ choices: [{ message: { audio: { data: 'YWJj' } } }] });
    await assert.rejects(synthesizeMimo('中文', new AbortController().signal), /音频/);
    globalThis.fetch = async () => Response.json({ choices: [{ finish_reason: 'length', message: { audio: { data: wav().toString('base64') } } }] });
    await assert.rejects(synthesizeMimo('中文', new AbortController().signal), /完整/);
  } finally { globalThis.fetch = original; if (previousKey === undefined) delete process.env.TTS_API_KEY; else process.env.TTS_API_KEY = previousKey; }
});

test('七天缓存、重启复用、同文本合并、失败可重试，过期音频清理', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'piforlearn-tts-'));
  let calls = 0;
  const service = new SpeechService(directory, async () => { calls++; return wav(); });
  let restarted: SpeechService | undefined;
  try {
    await service.cleanup();
    const signal = new AbortController().signal;
    await Promise.all([service.audio('相同内容', signal), service.audio('相同内容', signal)]); assert.equal(calls, 1);
    await service.audio('相同内容', signal); assert.equal(calls, 1);
    restarted = new SpeechService(directory, async () => { calls++; return wav(); });
    await restarted.audio('相同内容', signal); assert.equal(calls, 1);
    const filename = path.join(directory, (await readdir(directory)).find(f => f.endsWith('.wav'))!);
    const expired = new Date(Date.now() - 8 * 86400000); await utimes(filename, expired, expired);
    await service.audio('相同内容', signal); assert.equal(calls, 2);
    await utimes(filename, expired, expired); await service.cleanup(); assert.deepEqual(await readdir(directory), []);
    await writeFile(filename, 'corrupt'); await service.audio('相同内容', signal); assert.equal(calls, 3);
    let attempts = 0;
    const failures = new SpeechService(directory, async () => { if (++attempts === 1) throw new Error('模拟失败'); return wav(); });
    try { await assert.rejects(failures.audio('新内容', signal)); await failures.audio('新内容', signal); assert.equal(attempts, 2); }
    finally { failures.close(); }
  } finally { service.close(); restarted?.close(); await rm(directory, { recursive: true, force: true }); }
});

test('取消一个共享请求不影响另一个；全部停止则取消合成且不缓存', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'piforlearn-tts-abort-'));
  let release: () => void = () => {}, begin: () => void = () => {}, cancelled = false;
  let started = new Promise<void>(resolve => { begin = resolve; });
  const service = new SpeechService(directory, async (_text, signal) => {
    begin(); await new Promise<void>((resolve, reject) => { release = resolve; signal.addEventListener('abort', () => { cancelled = true; reject(new Error('cancelled')); }, { once: true }); }); return wav();
  });
  try {
    const first = new AbortController(), second = new AbortController();
    const a = service.audio('共享', first.signal), b = service.audio('共享', second.signal);
    const rejected = assert.rejects(a);
    await started;
    // Let both subscribers attach after their cache lookup.
    await new Promise(resolve => setTimeout(resolve, 30));
    first.abort(); await rejected; assert.equal(cancelled, false); release(); await b;
    started = new Promise<void>(resolve => { begin = resolve; });
    const controller = new AbortController(), pending = service.audio('独立', controller.signal), stopped = assert.rejects(pending);
    await started; controller.abort(); await stopped; assert.equal(cancelled, true);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await readdir(directory)).filter(f => f.endsWith('.wav')).length, 1);
  } finally { release(); service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('HTTP仅允许所属会话的已发布回复和已评分反馈；禁止任意文本及跨站调用', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'piforlearn-tts-api-'));
  const store = new LearningStore(':memory:'), library = new EvidenceLibrary();
  const sent: string[] = [];
  const speech = new SpeechService(directory, async text => { sent.push(text); return wav(); });
  const { app } = createApp(store, library, undefined, undefined, undefined, undefined, speech);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const id = store.createSession().id, other = store.createSession().id;
  const message = store.addMessage(id, { role: 'assistant', mode: 'course-qa', text: '', answer: { kind: 'answer', insufficient: true, title: '教材依据不足', notice: '请补充问题。', blocks: [] } });
  const target = { kind: 'message', id: message.id };
  const post = (session: string, body: unknown, suffix = '', origin?: string) => fetch(`${base}/api/sessions/${session}/speech${suffix}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) });
  try {
    assert.equal((await post(id, { target })).status, 200); assert.equal(sent.length, 0);
    const audio = await post(id, { target, part: 0 }, '/audio'); assert.equal(audio.status, 200); assert.match(audio.headers.get('Content-Type')!, /audio\/wav/); assert.equal((await audio.arrayBuffer()).byteLength, wav().length);
    const streamed = await post(id, { target, part: 0, voice: '茉莉', streaming: true }, '/audio');
    assert.match(streamed.headers.get('Content-Type')!, /text\/event-stream/);
    const events = await streamed.text(); assert.ok(events.includes('"type":"cached"')); assert.ok(events.includes('"type":"complete"'));
    assert.equal((await post(id, { target, part: 0, voice: 'not-a-voice', streaming: true }, '/audio')).status, 400);
    assert.equal((await post(other, { target, part: 0 }, '/audio')).status, 404);
    assert.equal((await post(id, { target, text: '任意文本' })).status, 400);
    assert.equal((await post(id, { target, part: 999 }, '/audio')).status, 404);
    assert.equal((await post(id, { target }, '', 'https://evil.example')).status, 403);
    const quizId = store.createQuiz(id, '练习', Array.from({ length: 5 }, () => ({ type: 'short', topic: '概念', prompt: '解释概念', answer: 'PRIVATE_ANSWER', rubric: ['PRIVATE_RUBRIC'], explanation: 'PRIVATE_EXPLANATION', citations: [] } as PrivateQuestion)));
    const q = store.quizzes(id).find(q => q.id === quizId)!.questions[0];
    const feedbackTarget = { kind: 'feedback', id: q.id };
    assert.equal((await post(id, { target: feedbackTarget, part: 0 }, '/audio')).status, 404);
    assert.equal((await post(id, { target: feedbackTarget, part: 0, streaming: true }, '/audio')).status, 404);
    store.beginAttempt(q.id, '学生答案'); store.failAttempt(q.id);
    assert.equal((await post(id, { target: feedbackTarget }, '')).status, 404);
    assert.ok(!sent.join('').includes('PRIVATE_'));
    store.beginAttempt(q.id, '学生答案'); store.completeAttempt(q.id, feedback, [], { skill: 'self-test', tools: [], evidenceIds: [], durationMs: 1 });
    const result = await post(id, { target: feedbackTarget, part: 0 }, '/audio'); assert.equal(result.status, 200); await result.arrayBuffer();
    assert.ok(sent.at(-1)!.includes('参考答案：PRIVATE_ANSWER')); assert.ok(!sent.at(-1)!.includes('PRIVATE_RUBRIC')); assert.ok(!sent.at(-1)!.includes('PRIVATE_QUOTE'));
  } finally { speech.close(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); await rm(directory, { recursive: true, force: true }); }
});
