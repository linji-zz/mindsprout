import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { LearningStore } from '../server/store.ts';
import { AssistantStore } from '../server/assistant.ts';
import { createApp, fetch } from './authenticated-app.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import type { AssistantRunner, AssistantRun } from '../server/assistant-agent.ts';
import type { AssistantDetail, AssistantEvent } from '../shared/assistant.ts';
import { streamAssistant } from '../src/assistant-api.ts';

test('独立助手持久化：恢复聊天、恢复中断状态、清空且不进入课程记录', () => {
  const learning = new LearningStore(':memory:');
  try {
    let store = new AssistantStore(learning.db);
    const { id } = store.create();
    store.save(id, { id: randomUUID(), role: 'user', text: '你好', status: 'complete', createdAt: new Date().toISOString() });
    store.save(id, { id: randomUUID(), role: 'assistant', text: '部分回答', status: 'generating', createdAt: new Date().toISOString() });
    store = new AssistantStore(learning.db);
    assert.equal(store.detail(id).messages[1].status, 'stopped');
    assert.equal(store.detail(id).messages[1].text, '部分回答');
    assert.deepEqual(learning.listSessions(), []);
    assert.equal(learning.progress().answered, 0);
    store.clear(id); assert.deepEqual(store.detail(id).messages, []);
  } finally { learning.close(); }
});

test('助手流式接口：先发送增量、连续对话、显式教材背景、中止、互斥与错误隔离', async () => {
  const learning = new LearningStore(':memory:'), library = new EvidenceLibrary();
  const calls: AssistantRun[] = [];
  let release = () => {};
  const runner: AssistantRunner = { async run(options) {
    calls.push(options); options.onDelta('你好，小芽');
    await new Promise<void>(resolve => {
      release = resolve;
      options.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    options.signal.throwIfAborted();
    if (options.history.at(-1)?.text === '失败') throw new Error('PRIVATE_PROVIDER_SECRET');
    return '你好，小芽为你解答。';
  } };
  const { app } = createApp(learning, library, undefined, undefined, undefined, undefined, undefined, runner);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/assistant`;
  async function post(url: string, body = {}) {
    return fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  const created = await (await post('/sessions')).json() as AssistantDetail;
  const path = `/sessions/${created.id}`;
  async function start(message: string, context?: unknown) {
    const response = await post(path + '/messages', { message, context });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.ok(first.includes('你好，小芽')); assert.ok(!first.includes('"type":"complete"'));
    return reader;
  }
  async function finish(reader: ReadableStreamDefaultReader<Uint8Array>) {
    let text = '';
    while (true) { const next = await reader.read(); if (next.done) return text; text += new TextDecoder().decode(next.value); }
  }
  try {
    assert.equal((await post(path + '/messages', { message: ' ' })).status, 400);
    const first = await start('你好');
    assert.equal(calls[0].background, undefined);
    assert.equal((await post(path + '/clear')).status, 409);
    assert.equal((await post(path + '/messages', { message: '重复发送' })).status, 409);
    release(); assert.match(await finish(first), /"type":"complete"/);
    let detail = await (await fetch(base + path)).json() as AssistantDetail;
    assert.equal(detail.messages[1].text, '你好，小芽为你解答。');
    const context = { moduleId: library.metadata.module.id, section: library.metadata.module.sections[0], topic: '蛋白质' };
    const second = await start('蛋白质是什么？', context);
    assert.equal(calls[1].history.length, 3);
    assert.match(calls[1].background!, /excerpts/);
    assert.match(calls[1].background!, /printedPage/);
    release(); await finish(second);
    const stopped = await start('请慢慢解释');
    const stop = await post(path + '/stop'); assert.equal(stop.status, 200);
    await finish(stopped);
    detail = await stop.json();
    assert.equal(detail.messages.at(-1)?.status, 'stopped');
    assert.equal(detail.messages.at(-1)?.text, '你好，小芽');
    assert.equal(detail.busy, false);
    const failure = await start('失败'); release();
    const error = await finish(failure); assert.match(error, /"type":"error"/); assert.ok(!error.includes('PRIVATE_PROVIDER_SECRET'));
    const disconnected = await start('断线'); await disconnected.cancel();
    await post(path + '/stop'); assert.equal(calls.at(-1)?.signal.aborted, true);
    assert.deepEqual(learning.listSessions(), []);
    const cleared = await (await post(path + '/clear')).json() as AssistantDetail;
    assert.equal(cleared.messages.length, 0);
  } finally { release(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); learning.close(); }
});

test('助手流式客户端处理跨字节中文和断线，不将缺失完成事件当作成功', async () => {
  const previous = globalThis.fetch;
  const events: AssistantEvent[] = [];
  const final: AssistantDetail = { id: 'test', messages: [], busy: false };
  const bytes = new TextEncoder().encode(`: heartbeat\n\ndata: ${JSON.stringify({ type: 'delta', text: '中文🌱' })}\n\ndata: ${JSON.stringify({ type: 'complete', detail: final })}\n\n`);
  globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i++) controller.enqueue(bytes.slice(i, i + 1));
    controller.close();
  } }));
  try {
    assert.deepEqual(await streamAssistant('test', {}, e => events.push(e), new AbortController().signal), final);
    assert.deepEqual(events[0], { type: 'delta', text: '中文🌱' });
    globalThis.fetch = async () => new Response('data: {"type":"delta","text":"部分"}\n\n');
    await assert.rejects(streamAssistant('test', {}, () => {}, new AbortController().signal), /连接中断/);
  } finally { globalThis.fetch = previous; }
});

test('系统向导按服务端账号提供功能与位置，不能伪造管理员或绕过教材背景开关', async () => {
  const learning = new LearningStore(':memory:'), library = new EvidenceLibrary(), calls: AssistantRun[] = [];
  const runner: AssistantRunner = { async run(options) { calls.push(options); options.onDelta('请打开复习中心。'); return '请打开复习中心。'; } };
  const { app, accounts } = createApp(learning, library, undefined, undefined, undefined, undefined, undefined, runner);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function post(url: string, body: unknown, cookie?: string) {
    return fetch(base + '/api/assistant' + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  }
  try {
    const adminSession = await (await post('/sessions', {})).json() as AssistantDetail;
    const location = { page: 'revision', moduleId: library.metadata.module.id };
    const adminReply = await post(`/sessions/${adminSession.id}/messages`, { message: '介绍系统功能', location });
    assert.equal(adminReply.status, 200); await adminReply.text();
    assert.match(calls[0].guide!, /#xiaoya:users/);
    assert.match(calls[0].guide!, /"currentPage":"复习中心"/);
    assert.ok(calls[0].guide!.includes(library.metadata.module.title));
    assert.equal(calls[0].background, undefined);

    const user = await accounts.register({ username: 'guide_student', password: 'guide-test-password', displayName: '学习者' });
    const cookie = `mindsprout_account=${accounts.issue(user.id)}`;
    const session = await (await post('/sessions', {}, cookie)).json() as AssistantDetail;
    const spoof = await post(`/sessions/${session.id}/messages`, { message: '介绍管理功能', role: 'admin', location: { ...location, page: 'users', role: 'admin' } }, cookie);
    assert.equal(spoof.status, 200); await spoof.text();
    assert.match(calls[1].guide!, /"role":"普通用户"/);
    assert.match(calls[1].guide!, /"currentPage":"未提供"/);
    assert.doesNotMatch(calls[1].guide!, /#xiaoya:(users|imports|reviews)/);
    assert.match(calls[1].guide!, /#xiaoya:revision/);
    assert.equal(calls[1].background, undefined);
    const invalid = await post(`/sessions/${session.id}/messages`, { message: '去哪', location: { page: '<script>unknown</script>' } }, cookie);
    assert.equal(invalid.status, 400); assert.equal(calls.length, 2);

    const guest = accounts.createGuest(), guestCookie = `mindsprout_account=${accounts.issue(guest.id)}`;
    const guestSession = await (await post('/sessions', {}, guestCookie)).json() as AssistantDetail;
    await (await post(`/sessions/${guestSession.id}/messages`, { message: '怎么改密码？', location: { page: 'account' } }, guestCookie)).text();
    assert.match(calls[2].guide!, /不能设置登录密码/);
    assert.match(calls[2].guide!, /"role":"访客"/);
    assert.deepEqual(learning.listSessions(), []);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); learning.close(); }
});
