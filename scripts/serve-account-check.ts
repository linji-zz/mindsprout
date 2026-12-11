// Isolated account UI fixture: real textbook, in-memory learning records, no paid API calls.
import { randomUUID } from 'node:crypto';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { LearningStore } from '../server/store.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { createApp } from '../server/app.ts';
import { AssistantStore } from '../server/assistant.ts';
import type { Mode, RunOptions } from '../shared/types.ts';
import type { z } from 'zod';
import type { AssistantRunner } from '../server/assistant-agent.ts';

const store = new LearningStore(':memory:'), library = new EvidenceLibrary();
const legacy = store.createSession('迁移前的营养学习', 'course-qa', 'food-nutrients');
store.addMessage(legacy.id, { role: 'user', mode: 'course-qa', text: '管理员原有的学习记录' });
const chats = new AssistantStore(store.db), chat = chats.create();
chats.save(chat.id, { id: randomUUID(), role: 'user', text: '迁移前的小芽聊天', status: 'complete', createdAt: new Date().toISOString() });
class CheckAgent extends CourseAgent {
  override async run<T>(mode: Mode, _id: string, _task: string, schema: z.ZodType<T>, _kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
    options.signal?.throwIfAborted();
    return { output: schema.parse({ kind: 'answer', title: '账号隔离检查', insufficient: true, blocks: [], notice: '这是隔离测试回复，不调用真实模型。' }), sources: [], trace: { skill: mode, tools: [], evidenceIds: [], durationMs: 1 } };
  }
}
const runner: AssistantRunner = { async run(options) {
  const answer = '这是你自己的小芽聊天。' + (options.history.at(-1)?.text || '');
  for (let i = 0; i < answer.length; i += 4) {
    options.signal.throwIfAborted(); options.onDelta(answer.slice(i, i + 4));
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  return answer;
} };
const instance = createApp(store, library, new CheckAgent(library, store), undefined, undefined, undefined, undefined, runner);
const server = instance.app.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address !== 'string') console.log(JSON.stringify({ base: `http://127.0.0.1:${address.port}`, legacySession: legacy.id, modelCalls: 0, persistence: 'memory' }));
});
const close = () => { instance.speech.close(); server.closeAllConnections(); server.close(() => { store.close(); process.exit(0); }); };
process.on('SIGTERM', close); process.on('SIGINT', close);
