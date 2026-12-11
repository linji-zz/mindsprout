import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AppError, config, root } from '../server/config.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { KnowledgeGraphService } from '../server/knowledge-graphs.ts';
import { KnowledgeGraphAgent } from '../server/graph-agent.ts';

const moduleId = process.argv[2] || 'chapter-03';
const library = new EvidenceLibrary().forModule(moduleId);
const directory = process.argv[3] ? path.resolve(process.argv[3]) : path.join(root, 'artifacts', `knowledge-graph-live-${Date.now()}`);
mkdirSync(directory, { recursive: true });
const graphs = new KnowledgeGraphService(library, new KnowledgeGraphAgent(path.join(directory, 'reviews')), directory);
const previousView = graphs.view(moduleId);
const job = graphs.start(moduleId, previousView.canRetry ? previousView.job!.id : undefined);
let previous = '';
const progress = () => {
  const current = graphs.view(moduleId).job!;
  const text = JSON.stringify({ status: current.status, completed: current.completedBatches, total: current.totalBatches, section: current.currentSection });
  if (text !== previous) { console.log(text); previous = text; }
};
progress(); const timer = setInterval(progress, 2000);
try {
  await graphs.idle(); progress();
  const view = graphs.view(moduleId);
  writeFileSync(path.join(directory, 'result.json'), JSON.stringify(view, null, 2));
  assert.equal(view.job!.status, 'completed', view.job!.message);
  const graph = view.graph!;
  assert.equal(graph.trace.skill, 'knowledge-graph');
  assert.equal(graph.processedSources, library.index.chunks.filter(c => c.usable).length);
  assert.ok(graph.nodes.length > 0 && graph.edges.length > 0);
  assert.ok(graph.nodes.every(n => n.sources.length > 0)); assert.ok(graph.edges.every(e => e.sources.length > 0));
  const report = { passed: true, model: config.modelId, moduleId, jobId: job.id, nodes: graph.nodes.length,
    edges: graph.edges.length, sources: graph.processedSources, excluded: graph.excludedSources, batches: view.job!.completedBatches,
    sections: graph.sections.map(s => ({ name: s.name, sources: s.sourceCount })), directory,
    note: '真实模型与教材端到端验证；引用可定位不等于关系语义已经人工审核。' };
  writeFileSync(path.join(root, 'artifacts/knowledge-graph-live-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  const report = { passed: false, moduleId, directory, message: error instanceof AppError ? error.message : error instanceof assert.AssertionError ? error.message : '验证未完成' };
  writeFileSync(path.join(root, 'artifacts/knowledge-graph-live-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report)); process.exitCode = 1;
} finally { clearInterval(timer); }
