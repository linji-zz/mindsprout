import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphJob, KnowledgeGraph } from '../shared/knowledge-graph.ts';
import { root } from '../server/config.ts';
import { EvidenceLibrary, type CourseIndex } from '../server/evidence.ts';
import { validateGraphExtraction, type GraphBatchResult } from '../server/graph-agent.ts';
import { chapterFingerprint, graphBatches } from '../server/knowledge-graphs.ts';

const library = new EvidenceLibrary();
const state = JSON.parse(readFileSync(path.join(library.courseDir, 'knowledge-graphs/state.json'), 'utf8')) as {
  graphs: KnowledgeGraph[]; jobs: { job: GraphJob; snapshot: CourseIndex; completed: Record<string, GraphBatchResult> }[];
};
const completedOnly = process.argv.includes('--completed-only');
const modules = completedOnly ? library.modules.filter(module =>
  state.graphs.findLast(graph => graph.moduleId === module.id)?.fingerprint === chapterFingerprint(library.forModule(module.id).index)) : library.modules;
const chapters = modules.map(module => {
  const graph = state.graphs.findLast(graph => graph.moduleId === module.id);
  assert.ok(graph, `${module.chapter}尚无知识图谱`);
  const chapter = library.forModule(module.id), work = state.jobs.find(work => work.job.id === graph.id);
  assert.equal(graph.fingerprint, chapterFingerprint(chapter.index), `${module.chapter}图谱已过期`);
  assert.ok(work); assert.equal(work.job.status, 'completed');
  const batches = graphBatches(work.snapshot);
  assert.equal(work.job.completedBatches, batches.length);
  for (const batch of batches) {
    const result: GraphBatchResult | undefined = work.completed[batch.id]; assert.ok(result);
    assert.equal(result.trace.skill, 'knowledge-graph'); assert.ok(result.trace.tools.includes('read_graph_batch'));
    validateGraphExtraction(chapter, batch, result.output);
  }
  const ids = new Set(graph.nodes.map(node => node.id)); assert.equal(ids.size, graph.nodes.length);
  assert.ok(graph.nodes.length > 0);
  for (const item of [...graph.nodes, ...graph.edges]) {
    assert.ok(item.sources.length > 0);
    for (const source of item.sources) {
      chapter.read(source.sourceId, true);
      const [validated] = chapter.validate([{ sourceId: source.sourceId, quote: source.quote }]);
      assert.equal(source.pdfPage, validated.pdfPage); assert.equal(source.printedPage, validated.printedPage);
    }
  }
  for (const edge of graph.edges) { assert.ok(ids.has(edge.from) && ids.has(edge.to)); assert.notEqual(edge.from, edge.to); }
  assert.equal(graph.processedSources, chapter.index.chunks.filter(c => c.usable && !c.retired).length);
  assert.equal(graph.excludedSources, chapter.index.chunks.filter(c => !c.usable || c.retired).length);
  for (const section of module.sections) {
    assert.ok(graph.sections.some(s => s.name === section && s.sourceCount > 0), `${module.chapter}缺少小节 ${section}`);
    assert.ok(graph.nodes.some(n => n.sections.includes(section)), `${module.chapter}小节没有知识点 ${section}`);
  }
  assert.ok(graph.overviewNodeIds.every(id => ids.has(id)));
  for (const page of graph.reading.pages)
    assert.ok(existsSync(path.join(library.courseDir, 'knowledge-graphs/versions', graph.id, 'pages', `${page.pdfPage}.png`)), `${module.chapter}缺少归档原页 ${page.pdfPage}`);
  return { id: module.id, chapter: module.chapter, title: module.title, nodes: graph.nodes.length, edges: graph.edges.length,
    processedSources: graph.processedSources, excludedSources: graph.excludedSources, batches: batches.length,
    reviewedSources: new Set([...graph.nodes, ...graph.edges].flatMap(item => item.sources).filter(s => s.reviewVersionId).map(s => s.sourceId)).size };
});
const report = { passed: true, complete: chapters.length === library.modules.length, requestedChapters: library.modules.length, chapters, totals: { chapters: chapters.length,
  nodes: chapters.reduce((sum, c) => sum + c.nodes, 0), edges: chapters.reduce((sum, c) => sum + c.edges, 0),
  processedSources: chapters.reduce((sum, c) => sum + c.processedSources, 0), excludedSources: chapters.reduce((sum, c) => sum + c.excludedSources, 0),
  batches: chapters.reduce((sum, c) => sum + c.batches, 0) },
  checkedAt: new Date().toISOString(), checks: ['所有已导入章节具有当前版本图谱', '全部批次已读取并通过提取契约', '节点与关系来源和双页码匹配', '端点完整与概览引用有效', '可用正文覆盖及隔离数量匹配', '全部图谱版本原页已归档'] };
mkdirSync(path.join(root, 'artifacts'), { recursive: true });
writeFileSync(path.join(root, `artifacts/knowledge-graphs-${completedOnly ? 'partial' : 'all'}-validation.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.passed, complete: report.complete, totals: report.totals }, null, 2));
