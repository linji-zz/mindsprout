import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { AssistantAgent } from '../server/assistant-agent.ts';
import { config, root } from '../server/config.ts';
import type { AssistantMessage } from '../shared/assistant.ts';
import { AssistantStore } from '../server/assistant.ts';
import { LearningStore } from '../server/store.ts';

test('真实助手运行时不向模型发送服务器工作目录或开发环境信息', async () => {
  const requests: Record<string, any>[] = [];
  const provider = createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    requests.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const emit = (delta: unknown, finish_reason: string | null = null) => res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: 'fixture', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    emit({ role: 'assistant', content: '知芽支持课程学习和复习。' }); emit({}, 'stop'); res.end('data: [DONE]\n\n');
  });
  provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
  const address = provider.address(); assert.ok(address && typeof address !== 'string');
  const before = { baseUrl: config.baseUrl, modelId: config.modelId, compat: config.compat, thinking: config.thinking };
  const previousKey = process.env.MODEL_API_KEY;
  Object.assign(config, { baseUrl: `http://127.0.0.1:${address.port}/v1`, modelId: 'fixture', compat: 'openai', thinking: 'off' });
  process.env.MODEL_API_KEY = 'fixture-key';
  try {
    const history: AssistantMessage[] = [{ id: randomUUID(), role: 'user', text: '这个系统能做什么？', status: 'complete', createdAt: new Date().toISOString() }];
    const agent = new AssistantAgent();
    const answer = await agent.run({ history, signal: AbortSignal.timeout(10000), onDelta() {} });
    assert.ok(answer.includes('知芽'));
    const payload = JSON.stringify(requests[0]).replaceAll('\\\\', '/').replaceAll('\\', '/').toLowerCase();
    assert.equal(payload.includes(root.replaceAll('\\', '/').toLowerCase()), false, '模型请求不得包含服务器项目路径');
    const system = requests[0].messages.filter((message: { role: string }) => message.role === 'system').map((message: { content: string }) => message.content).join('\n');
    assert.doesNotMatch(system, /Current working directory|You are pi,|AGENTS\.md|\/docs\/|npm install/i, '通用聊天不应继承编码代理开发环境提示');
    assert.ok(system.includes('知芽'));
    assert.ok(system.includes('#xiaoya:revision'));
    assert.equal(requests[0].tools?.length ?? 0, 0);
    history.push({ id: randomUUID(), role: 'assistant', text: `旧回复错误地提到了 ${root.replaceAll('\\', '/')}、C:/Users/previous-developer/Projects/PrivateApp 和 /opt/piforlearn/releases/previous-release 这些内部目录。`, status: 'complete', createdAt: new Date().toISOString() },
      { id: randomUUID(), role: 'user', text: `上条提到的 ${root} 是什么？`, status: 'complete', createdAt: new Date().toISOString() });
    await agent.run({ history, signal: AbortSignal.timeout(10000), onDelta() {} });
    const next = JSON.stringify(requests[1]).replaceAll('\\\\', '/').replaceAll('\\', '/').toLowerCase();
    assert.equal(next.includes(root.replaceAll('\\', '/').toLowerCase()), false, '旧回复和用户转述也不能把内部路径重新带入模型');
    assert.ok(next.includes('内部路径已隐藏'));
    assert.equal(next.includes('previous-developer'), false, '迁移的旧聊天不能泄露另一台机器的目录');
    assert.equal(next.includes('previous-release'), false, '不能泄露服务器旧发布目录');
  } finally {
    Object.assign(config, before);
    if (previousKey === undefined) delete process.env.MODEL_API_KEY; else process.env.MODEL_API_KEY = previousKey;
    provider.closeAllConnections(); await new Promise<void>(resolve => provider.close(() => resolve()));
  }
});

test('恢复旧助手聊天时隐藏内部目录，保留原始记录与用户文字', () => {
  const learning = new LearningStore(':memory:');
  try {
    const store = new AssistantStore(learning.db), { id } = store.create();
    const messageId = randomUUID(), original = `与 ${root.replaceAll('\\', '/')} 相关的内容`;
    store.save(id, { id: messageId, role: 'assistant', text: original, status: 'complete', createdAt: new Date().toISOString() });
    store.save(id, { id: randomUUID(), role: 'user', text: '我的问题保持不变', status: 'complete', createdAt: new Date().toISOString() });
    assert.equal(store.detail(id).messages[0].text.includes(root.replaceAll('\\', '/')), false);
    assert.match(store.detail(id).messages[0].text, /内部路径已隐藏/);
    assert.equal(store.detail(id).messages[1].text, '我的问题保持不变');
    assert.equal(JSON.parse(String(learning.db.prepare('SELECT payload FROM assistant_messages WHERE id=?').get(messageId)!.payload)).text, original);
  } finally { learning.close(); }
});
