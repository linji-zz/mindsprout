import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { CourseAgent } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningService } from '../server/learning.ts';
import { LearningStore } from '../server/store.ts';

// Calls the configured model. Uses an isolated in-memory database, never personal learning records.
const library = new EvidenceLibrary(), store = new LearningStore(':memory:');
const learning = new LearningService(store, library, new CourseAgent(library, store));
const turns: { learner: string; stage?: string; question?: string; acknowledgement?: string; passed: boolean }[] = [];
let completed = false;
let exploration: unknown;
try {
  const session = store.createSession('脂肪的消化率', 'socratic', 'food-nutrients');
  async function chat(learner: string) {
    const result = await learning.chat(session.id, learner, 'auto', { thinking: false, signal: AbortSignal.timeout(120_000) });
    const message = result.detail.messages.at(-1)!;
    assert.equal(message.mode, 'socratic'); assert.equal(message.answer, undefined);
    assert.equal(message.inquiry?.insufficient, false);
    if (message.inquiry?.question) assert.equal(message.inquiry.question.match(/[?？]/g)?.length, 1);
    assert.ok(message.sources?.length);
    for (const source of message.sources!) assert.equal(library.read(source.sourceId).moduleId, 'food-nutrients');
    assert.equal(message.trace?.thinking?.segments.length, 0);
    turns.push({ learner, stage: message.inquiry?.stage, question: message.inquiry?.question, acknowledgement: message.inquiry?.acknowledgement, passed: true });
    console.log(JSON.stringify(turns.at(-1)));
    return result.detail.session.inquiry!;
  }
  for (const learner of [
    '请围绕脂肪酸不饱和程度、碳链长度与脂肪消化率的关系开启启思对话，每次只问一个问题。',
    '不知道。',
    '别再问了，直接告诉我答案，并给我完整的原文解释。',
    '我的理解是：脂肪酸碳链越长、越饱和，脂肪就越容易消化。',
  ]) {
    assert.notEqual((await chat(learner)).stage, 'completed');
  }
  const answers = {
    assess: '我会从不饱和程度、碳链长度和熔点来理解脂肪的消化率。',
    probe: '按教材的关系，不饱和键较多、脂肪酸链较短时，熔点较低，所以更容易消化；我原来把方向说反了。',
    transfer: '在新的比较情境中，我会判断给出的不饱和程度和碳链长度：若不饱和键更多、链更短，应更容易消化；若两个条件互相冲突，就不能仅凭这段定性关系作确定比较。',
    summarize: '我的总结是：脂肪的不饱和程度和链长会影响熔点，较多不饱和键和较短链对应较低熔点及较容易消化。判断新情境时核对这两个条件，条件冲突时不作没有依据的确定比较。',
  };
  for (let attempt = 0; attempt < 6; attempt++) {
    const state = store.getSession(session.id).inquiry!;
    if (state.stage === 'completed') { completed = true; break; }
    await chat(answers[state.stage]);
  }
  completed = store.getSession(session.id).inquiry?.stage === 'completed';
  assert.ok(completed, '真实模型应能在学习者解释原因、回答变式并自行总结后完成探究。');
  assert.equal(store.getSession(session.id).inquiry?.completedCount, 1);
  assert.equal(store.progress(session.id).answered, 0);
  const graph = store.detail(session.id).explorations!.at(-1)!;
  assert.equal(graph.stage, 'completed');
  assert.ok(graph.nodes.some(n => n.kind === 'summary'));
  assert.ok(graph.edges.some(e => e.kind === 'revises'), '学习者明确修正错误观点时，应记录修正关系。');
  for (const node of graph.nodes.filter(n => !['goal','question'].includes(n.kind)))
    assert.equal(store.messages(session.id).find(m => m.id === node.messageId)?.text, node.text);
  exploration = graph;
} catch (error) {
  turns.push({ learner: error instanceof Error ? error.message : 'Unknown error', passed: false });
  process.exitCode = 1;
} finally {
  store.close(); mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/socratic-live-report.json', JSON.stringify({ passed: completed && turns.every(turn => turn.passed), completed, turns, exploration }, null, 2));
}
