import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { AssistantAgent } from '../server/assistant-agent.ts';
import type { AssistantMessage } from '../shared/assistant.ts';

const agent = new AssistantAgent(), history: AssistantMessage[] = [];
const started = Date.now();
let deltas = 0;
function message(role: 'user' | 'assistant', text: string): AssistantMessage {
  return { id: randomUUID(), role, text, status: 'complete', createdAt: new Date().toISOString() };
}
history.push(message('user', '我的盆栽叫青豆。请记住这个名字，只回复“收到”。'));
const first = await agent.run({ history, signal: AbortSignal.timeout(90000), onDelta: () => { deltas++; } });
history.push(message('assistant', first), message('user', '我的盆栽叫什么？只回复名字。'));
const second = await agent.run({ history, signal: AbortSignal.timeout(90000), onDelta: () => { deltas++; } });
assert.ok(second.includes('青豆'), '真实模型应记住上一轮聊天内容');
assert.ok(deltas > 0, '真实模型应产生文字增量');
const report = { ok: true, streamed: deltas > 0, remembersPreviousTurn: true, durationMs: Date.now() - started };
const dir = path.resolve('artifacts/xiaoya-assistant'); mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, 'live-check.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
