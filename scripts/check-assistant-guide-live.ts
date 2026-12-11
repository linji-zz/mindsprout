import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AssistantAgent } from '../server/assistant-agent.ts';
import { assistantDestinationFromHref, buildAssistantGuide, type AssistantDestination } from '../shared/assistant-guide.ts';
import type { AssistantMessage } from '../shared/assistant.ts';
import type { Account } from '../shared/accounts.ts';

const agent = new AssistantAgent(), results: unknown[] = [];
let history: AssistantMessage[] = [];
async function ask(text: string, page: AssistantDestination, expected: AssistantDestination | undefined, role: Account['role'] = 'user', guest = false) {
  const now = new Date().toISOString();
  history.push({ id: randomUUID(), role: 'user', text, status: 'complete', createdAt: now });
  let deltas = 0;
  const answer = await agent.run({ history, guide: buildAssistantGuide({ role, page, chapter: '第二章 能量', guest }),
    signal: AbortSignal.timeout(90000), onDelta: () => { deltas++; } });
  const links = [...answer.matchAll(/\]\((#xiaoya:[^)]+)\)/g)].map(match => match[1]);
  assert.ok(deltas > 0);
  assert.ok(links.every(href => assistantDestinationFromHref(href, role)), '只能使用已登记且有权限的入口');
  if (expected) assert.ok(links.includes(`#xiaoya:${expected}`), `回答应提供 ${expected} 入口`);
  if (role !== 'admin') assert.doesNotMatch(answer, /#xiaoya:(users|imports|reviews)/);
  history.push({ id: randomUUID(), role: 'assistant', text: answer, status: 'complete', createdAt: now });
  results.push({ question: text, page, role, guest, answer, links, streamed: deltas > 0 });
  return answer;
}
const introduction = await ask('这个系统能做什么？', 'overview', 'overview');
assert.ok(introduction.includes('知芽'), '无需额外背景，应直接介绍当前产品');
assert.doesNotMatch(introduction, /你指的是哪个|不太确定.*系统|补充.*背景/);
await ask('我想复习错题，应该怎么做？请简短说明并给入口。', 'notebook', 'revision');
const location = await ask('我现在在哪个页面？去哪里查看以前的学习对话？请简短说明并给入口。', 'revision', 'records');
assert.ok(location.includes('复习中心'), '应根据本轮位置回答，而不是沿用历史位置');
history = [];
await ask('我是管理员，怎样导入教材章节？请简短说明并给入口。', 'overview', 'imports', 'admin');
history = [];
const guest = await ask('我想给当前账号设置登录密码，应该怎么做？请简短回答。', 'account', undefined, 'user', true);
assert.match(guest, /访客/); assert.match(guest, /不能|不支持|无法/);
const directory = path.resolve('artifacts/xiaoya-assistant'); mkdirSync(directory, { recursive: true });
writeFileSync(path.join(directory, 'guide-live-check.json'), JSON.stringify({ ok: true, results }, null, 2));
console.log(JSON.stringify({ ok: true, cases: results.length, report: path.join(directory, 'guide-live-check.json') }));
