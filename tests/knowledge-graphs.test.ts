import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EvidenceLibrary, type CourseIndex } from '../server/evidence.ts';
import { KnowledgeGraphService, graphBatches } from '../server/knowledge-graphs.ts';
import { filterUnverifiedGraphRelations, graphModelError, groundGraphNames, validateGraphExtraction, type GraphBatch, type GraphBatchResult, type GraphExtractor } from '../server/graph-agent.ts';
import { LearningStore } from '../server/store.ts';
import { createApp, fetch } from './authenticated-app.ts';
import { isGraphRequest } from '../server/learning.ts';

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), 'pi-knowledge-graph-'));
  const module = { id: 'chapter-test', title: '营养基础', chapter: '第一章', pdfPages: [21, 22], sections: ['基础', '评估', '图表'] };
  const other = { id: 'chapter-other', title: '其他章节', chapter: '第二章', pdfPages: [23, 23], sections: ['其他'] };
  const index: CourseIndex = { metadata: { title: '测试教材', authors: '测试', edition: '第一版', isbn: 'test', sha256: 'test-version',
    module, modules: [module, other], relativePdfPath: 'test.pdf', issues: [],
    pages: [21, 22, 23].map(pdfPage => ({ pdfPage, printedPage: String(pdfPage - 20), footerVerified: true, width: 600, height: 800 })) },
    chunks: [
      { id: 'a', section: '基础', text: '蛋白质由氨基酸组成，蛋白质是机体的重要组成成分。', usable: true },
      { id: 'b', section: '评估', text: '蛋白质又称膳食蛋白质。蛋白质营养状态可以通过氮平衡进行评估。', usable: true },
      { id: 'c', section: '图表', text: '尚未复核的图表文字，不作为教学依据。', usable: false },
    ].map((chunk, i) => ({ ...chunk, moduleId: module.id, chapter: module.chapter, sectionLabel: chunk.section,
      pdfPage: i ? 22 : 21, printedPage: i ? '2' : '1', bbox: [10, 20, 300, 80], quality: chunk.usable ? 'text' : 'unreviewed-table' })) };
  index.chunks.push({ ...index.chunks[0], id: 'outside', moduleId: other.id, section: '其他', pdfPage: 23, printedPage: '3' });
  mkdirSync(path.join(directory, 'pages'));
  writeFileSync(path.join(directory, 'pages/21.png'), Buffer.from('archived-original-page'));
  const library = new EvidenceLibrary(index, directory);
  return { library, directory };
}

function extracted(batch: GraphBatch): GraphBatchResult {
  const source = batch.chunks[0], citations = [{ sourceId: source.id, quote: source.text }];
  const first = batch.section === '基础';
  return { output: { summary: first ? '本批说明蛋白质的组成与基本概念。' : '本批说明蛋白质营养状态的评估。',
    nodes: [
      { id: 'protein', label: first ? '蛋白质' : '膳食蛋白质', aliases: first ? [] : ['蛋白质'], kind: '营养素',
        description: '蛋白质是机体的重要组成成分。', core: true, citations },
      { id: 'detail', label: first ? '氨基酸' : '氮平衡', aliases: [], kind: first ? '概念' : '指标',
        description: first ? '氨基酸组成蛋白质。' : '氮平衡用于评估蛋白质营养状态。', core: false, citations },
    ], edges: [{ from: 'protein', to: 'detail', label: first ? '由其组成' : '通过其评估',
      description: first ? '蛋白质由氨基酸组成。' : '蛋白质营养状态可以通过氮平衡进行评估。', citations }], notes: [] },
    trace: { skill: 'knowledge-graph', tools: ['read_graph_batch'], durationMs: 5 } };
}
const extractor: GraphExtractor = { extract: async (_library, batch) => extracted(batch) };

test('完整处理可用正文、跨节同义合并，节点与关系保留证据和双页码', async () => {
  const f = fixture(), service = new KnowledgeGraphService(f.library, extractor);
  const chapter = f.library.forModule('chapter-test');
  const batches = graphBatches(chapter.index, 25);
  assert.deepEqual(batches.flatMap(b => b.chunks.map(c => c.id)), ['a', 'b']);
  const job = service.start('chapter-test'); await service.idle();
  const view = service.view('chapter-test'), graph = view.graph!;
  assert.equal(view.job!.status, 'completed'); assert.equal(graph.id, job.id);
  assert.equal(graph.nodes.length, 3); assert.equal(graph.edges.length, 2);
  const protein = graph.nodes.find(n => n.label === '蛋白质')!;
  assert.deepEqual(protein.aliases, ['膳食蛋白质']); assert.deepEqual(protein.sections, ['基础', '评估']);
  assert.equal(protein.sources.length, 2); assert.equal(protein.sources[0].printedPage, '1');
  assert.equal(protein.sources[0].pdfPage, 21); assert.equal(protein.sources[0].pageWidth, 600);
  assert.equal(graph.processedSources, 2); assert.equal(graph.excludedSources, 1);
  assert.ok(graph.sections.some(s => s.name === '图表' && s.sourceCount === 0 && s.excludedCount === 1));
  assert.ok(graph.overviewNodeIds.every(id => graph.nodes.some(n => n.id === id)));
  assert.equal(view.stale, false);
  assert.equal(readFileSync(service.pagePath(graph.id, 21), 'utf8'), 'archived-original-page');
});

test('部分失败不发布，重启后只重试未完成批次，错误不泄露内部信息', async () => {
  const f = fixture(), calls: string[] = [];
  const failing: GraphExtractor = { extract: async (_library, batch) => {
    calls.push(batch.section); if (batch.section === '评估') throw new Error('PRIVATE_TOKEN_SENTINEL'); return extracted(batch);
  } };
  const first = new KnowledgeGraphService(f.library, failing), job = first.start('chapter-test'); await first.idle();
  const failed = first.view('chapter-test');
  assert.equal(failed.graph, undefined); assert.equal(failed.job!.completedBatches, 1);
  assert.equal(failed.canRetry, true); assert.ok(!failed.job!.message.includes('PRIVATE_TOKEN_SENTINEL'));
  const restarted = new KnowledgeGraphService(f.library, { extract: async (_library, batch) => { calls.push(batch.section); return extracted(batch); } });
  assert.equal(restarted.start('chapter-test', job.id).id, job.id); await restarted.idle();
  assert.deepEqual(calls, ['基础', '评估', '评估']);
  assert.equal(restarted.view('chapter-test').job!.completedBatches, 2);
  assert.equal(restarted.view('chapter-test').job!.processedSources, 2);
});

test('余额不足保留明确错误和已完成批次，充值后继续；不返回供应商原始错误', async () => {
  for (const message of ['402 payment required', 'Insufficient Balance', 'Sorry, your account balance is insufficient'])
    assert.equal(graphModelError(message).code, 'MODEL_BALANCE');
  const unknown = graphModelError('403 PRIVATE_TOKEN_SENTINEL');
  assert.equal(unknown.code, 'MODEL_UNAVAILABLE'); assert.ok(!unknown.message.includes('PRIVATE_TOKEN_SENTINEL'));
  const f = fixture(), calls: string[] = []; let funded = false;
  const service = new KnowledgeGraphService(f.library, { extract: async (_library, batch) => {
    calls.push(batch.section);
    if (!funded && batch.section === '评估') throw graphModelError('402 Insufficient Balance PRIVATE_TOKEN_SENTINEL');
    return extracted(batch);
  } });
  const job = service.start('chapter-test'); await service.idle();
  const failed = service.view('chapter-test');
  assert.equal(failed.job!.errorCode, 'MODEL_BALANCE'); assert.equal(failed.job!.completedBatches, 1);
  assert.ok(failed.canRetry && !failed.job!.message.includes('PRIVATE_TOKEN_SENTINEL'));
  funded = true; service.start('chapter-test', job.id); await service.idle();
  assert.equal(service.view('chapter-test').job!.status, 'completed');
  assert.equal(service.view('chapter-test').job!.errorCode, undefined);
  assert.deepEqual(calls, ['基础', '评估', '评估']);
});

test('并发请求复用活动任务；重新生成期间和失败后保留旧图谱', async () => {
  const f = fixture(); let fail = false, gate: Promise<void> = Promise.resolve(), release = () => {};
  const service = new KnowledgeGraphService(f.library, { extract: async (_library, batch) => {
    await gate; if (fail) throw new Error('fixture failure'); return extracted(batch);
  } });
  service.start('chapter-test'); await service.idle(); const original = service.view('chapter-test').graph!;
  gate = new Promise<void>(resolve => { release = resolve; }); fail = true;
  const second = service.start('chapter-test');
  assert.equal(service.start('chapter-test').id, second.id);
  assert.equal(service.view('chapter-test').graph!.id, original.id);
  release(); await service.idle();
  assert.equal(service.view('chapter-test').job!.status, 'failed');
  assert.equal(service.view('chapter-test').graph!.id, original.id);
  fail = false; service.start('chapter-test', second.id); await service.idle();
  assert.equal(service.view('chapter-test').graph!.id, second.id);
  assert.equal(service.version(original.id).id, original.id);
});

test('教材更新提示过期，旧版本证据保持不变；生成期间更新不发布', async () => {
  const f = fixture(), service = new KnowledgeGraphService(f.library, extractor);
  service.start('chapter-test'); await service.idle(); const original = service.view('chapter-test').graph!;
  f.library.index.chunks[0].text = '教材已更新，原先的摘录已经改变。';
  writeFileSync(path.join(f.directory, 'pages/21.png'), 'changed-current-page');
  assert.equal(service.view('chapter-test').stale, true);
  assert.ok(service.version(original.id).nodes[0].sources[0].quote.includes('氨基酸'));
  assert.equal(readFileSync(service.pagePath(original.id, 21), 'utf8'), 'archived-original-page');
  assert.throws(() => service.pagePath(original.id, 999));
  assert.throws(() => service.pagePath('../anything', 21));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f2 = fixture(), changing = new KnowledgeGraphService(f2.library, { extract: async (_library, batch) => { await gate; return extracted(batch); } });
  const job = changing.start('chapter-test'); f2.library.index.chunks[0].usable = false; release(); await changing.idle();
  assert.equal(changing.view('chapter-test').job!.status, 'failed'); assert.equal(changing.view('chapter-test').graph, undefined);
  assert.equal(changing.view('chapter-test').canRetry, false);
  assert.throws(() => changing.start('chapter-test', job.id), /已更新/);
});

test('服务中断恢复为可重试状态，保留已保存的批次', async () => {
  const f = fixture();
  const service = new KnowledgeGraphService(f.library, { extract: async (_library, batch) => {
    if (batch.section === '评估') throw new Error('stop'); return extracted(batch);
  } });
  service.start('chapter-test'); await service.idle();
  const target = path.join(service.directory, 'state.json');
  const state = JSON.parse(readFileSync(target, 'utf8')); state.jobs[0].job.status = 'extracting'; writeFileSync(target, JSON.stringify(state));
  const restarted = new KnowledgeGraphService(f.library, extractor), view = restarted.view('chapter-test');
  assert.equal(view.job!.status, 'failed'); assert.match(view.job!.message, /重启/); assert.equal(view.job!.completedBatches, 1);
});

test('不同章节可并行提取，同章仍去重；等待任务包含全部工作者', async () => {
  const f = fixture();
  f.library.index.chunks.find(c => c.id === 'outside')!.text = f.library.index.chunks.find(c => c.id === 'b')!.text;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = new KnowledgeGraphService(f.library, { extract: async (_library, batch) => { await gate; return extracted(batch); } }, undefined, 4);
  const first = service.start('chapter-test'), second = service.start('chapter-other');
  assert.equal(service.view('chapter-test').job!.status, 'extracting');
  assert.equal(service.view('chapter-other').job!.status, 'extracting');
  assert.equal(service.start('chapter-other').id, second.id);
  release(); await service.idle();
  assert.equal(service.view('chapter-test').graph!.id, first.id);
  assert.equal(service.view('chapter-other').graph!.id, second.id);
});

test('拒绝跨批/跨章/隔离证据、伪造摘录、缺失关系端点和未出现的概念', () => {
  const f = fixture(), chapter = f.library.forModule('chapter-test'), batch = graphBatches(chapter.index)[0];
  for (const id of ['b', 'outside', 'c', 'missing']) {
    const result = extracted(batch).output; result.nodes[0].citations[0].sourceId = id;
    assert.throws(() => validateGraphExtraction(chapter, batch, result));
  }
  const fabricated = extracted(batch).output; fabricated.edges[0].citations[0].quote = '这是一段虚构的摘录，包含蛋白质和氨基酸。';
  assert.throws(() => validateGraphExtraction(chapter, batch, fabricated));
  const dangling = extracted(batch).output; dangling.edges[0].to = 'missing'; assert.throws(() => validateGraphExtraction(chapter, batch, dangling));
  const unmentioned = extracted(batch).output; unmentioned.nodes[0].label = '维生素'; assert.throws(() => validateGraphExtraction(chapter, batch, unmentioned));
  const duplicate = extracted(batch).output; duplicate.nodes[1].id = duplicate.nodes[0].id; assert.throws(() => validateGraphExtraction(chapter, batch, duplicate));
});

test('未执行受控读取的 Agent 不得发布图谱；无可用正文不能开始', async () => {
  const f = fixture(), service = new KnowledgeGraphService(f.library, { extract: async (_library, batch) => {
    const result = extracted(batch); result.trace.tools = []; return result;
  } });
  service.start('chapter-test'); await service.idle();
  assert.equal(service.view('chapter-test').graph, undefined);
  assert.equal(service.view('chapter-test').job!.status, 'failed');
  f.library.index.chunks.forEach(c => { c.usable = false; });
  assert.throws(() => service.start('chapter-other'), /没有可用正文/);
  assert.throws(() => service.start('missing'));
});

test('候选关系不能通过校验时明确记录未采用原因，节点与来源校验仍必须通过', () => {
  const f = fixture(), chapter = f.library.forModule('chapter-test'), batch = graphBatches(chapter.index)[0];
  const output = extracted(batch).output;
  output.edges.push({ ...structuredClone(output.edges[0]), to: 'not-returned' });
  const filtered = filterUnverifiedGraphRelations(chapter, batch, output);
  assert.equal(filtered.edges.length, 1); assert.equal(filtered.nodes.length, 2);
  assert.match(filtered.notes[0].reason, /1 条候选关系.*未采用/);
  assert.deepEqual(filtered.notes[0].sourceIds, ['a']);
  output.nodes[0].citations[0].sourceId = 'outside';
  assert.throws(() => filterUnverifiedGraphRelations(chapter, batch, output));
});

test('同义词必须有原文依据，组成项和下位概念不会作为别名合并，概括标题不能用别名绕过校验', () => {
  const f = fixture(), chapter = f.library.forModule('chapter-test'), batch = graphBatches(chapter.index)[0];
  const output = extracted(batch).output; output.nodes[0].aliases = ['氨基酸'];
  assert.throws(() => validateGraphExtraction(chapter, batch, output));
  const grounded = groundGraphNames(output);
  assert.deepEqual(grounded.nodes[0].aliases, []); assert.match(grounded.notes[0].reason, /同义词/);
  assert.doesNotThrow(() => validateGraphExtraction(chapter, batch, grounded));
  grounded.nodes[0].label = '蛋白质的组成与功能'; grounded.nodes[0].aliases = ['蛋白质'];
  assert.throws(() => validateGraphExtraction(chapter, batch, grounded), /label本身/);
});

test('HTTP 章节按钮与对话入口提交相同后台任务，支持 SSE、引用归档与失败请求', async () => {
  const f = fixture(), store = new LearningStore(':memory:');
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const graphs = new KnowledgeGraphService(f.library, { extract: async (_library, batch) => { await gate; return extracted(batch); } });
  const { app } = createApp(store, f.library, undefined, undefined, graphs);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string'); const base = `http://127.0.0.1:${address.port}`;
  const post = (url: string, body: unknown, accept = 'application/json') => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept }, body: JSON.stringify(body) });
  try {
    const session = await (await post('/api/sessions', { topic: '基础', moduleId: 'chapter-test' })).json();
    const response = await post(`/api/sessions/${session.session.id}/messages`, { message: '生成本章知识图谱' });
    assert.equal(response.status, 200); const chat = await response.json();
    assert.equal(chat.trace.skill, 'knowledge-graph'); assert.equal(chat.detail.messages.at(-1).graphTask.moduleId, 'chapter-test');
    const duplicate = await post('/api/knowledge-graphs/chapter-test', {}); assert.equal(duplicate.status, 202);
    const job = (await duplicate.json()).job; assert.equal(job.id, chat.detail.messages.at(-1).graphTask.jobId);
    const streamed = await post(`/api/sessions/${session.session.id}/messages`, { message: '/skill:knowledge-graph' }, 'text/event-stream');
    assert.match(await streamed.text(), /"type":"complete"/);
    release(); await graphs.idle();
    const view = await (await fetch(base + '/api/knowledge-graphs/chapter-test')).json(); assert.equal(view.graph.id, job.id);
    const reading = await (await fetch(`${base}/api/knowledge-graphs/versions/${job.id}/reading`)).json(); assert.equal(reading.module.id, 'chapter-test');
    assert.equal(await (await fetch(`${base}/api/knowledge-graphs/versions/${job.id}/pages/21.png`)).text(), 'archived-original-page');
    assert.equal((await fetch(`${base}/api/knowledge-graphs/versions/${job.id}/pages/23.png`)).status, 404);
    assert.equal((await post('/api/knowledge-graphs/missing', {})).status, 409);
    assert.equal((await post('/api/knowledge-graphs/chapter-test', { retryJobId: 'invalid' })).status, 400);
    const denied = await fetch(base + '/api/knowledge-graphs/chapter-test', { method: 'POST', headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 403);
  } finally { release(); await graphs.idle(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
});

test('图谱请求识别明确生成意图，普通提问和否定请求不启动任务', () => {
  for (const text of ['生成本章知识图谱', '请为第一章构建知识图谱', '重新生成概念图谱', '/skill:knowledge-graph']) assert.equal(isGraphRequest(text), true);
  for (const text of ['什么是知识图谱？', '不要生成知识图谱', '暂不更新知识图谱', '帮我梳理这一节重点']) assert.equal(isGraphRequest(text), false);
});
