import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CourseInfo } from '../shared/types.ts';
import type { GraphJob, KnowledgeGraphView } from '../shared/knowledge-graph.ts';
import { config, root } from '../server/config.ts';
import { accessHeaders, checkFetch as fetch } from './access-check.ts';

const base = process.env.GRAPH_SERVER_URL || `http://127.0.0.1:${config.port}`;
await accessHeaders(base);
const reportPath = path.join(root, 'artifacts/knowledge-graphs-all-report.json');
mkdirSync(path.dirname(reportPath), { recursive: true });
async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(base + url, { method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error?.message || `请求失败 ${response.status}`);
  return value;
}
const course = await request<CourseInfo>('/api/course'), modules = course.modules || [course.module];
const retries = new Map<string, number>(); let last = '';
for (const module of modules) {
  const view = await request<KnowledgeGraphView>(`/api/knowledge-graphs/${module.id}`);
  if (view.graph && !view.stale) continue;
  if (!view.job || ['completed', 'failed'].includes(view.job.status))
    await request(`/api/knowledge-graphs/${module.id}`, view.canRetry ? { retryJobId: view.job!.id } : {});
}
for (;;) {
  const views = await Promise.all(modules.map(module => request<KnowledgeGraphView>(`/api/knowledge-graphs/${module.id}`)));
  const balanceBlocked = views.some(view => view.job?.status === 'failed' && view.job.errorCode === 'MODEL_BALANCE');
  const chapters = await Promise.all(modules.map(async (module, index) => {
    const view = views[index];
    if (!balanceBlocked && (!view.graph || view.stale) && view.canRetry && (retries.get(module.id) || 0) < 3) {
      retries.set(module.id, (retries.get(module.id) || 0) + 1);
      const resumed = await request<{ job: GraphJob }>(`/api/knowledge-graphs/${module.id}`, { retryJobId: view.job!.id });
      view.job = resumed.job; view.canRetry = false;
      console.log(JSON.stringify({ retry: module.id, attempt: retries.get(module.id) }));
    }
    return { id: module.id, chapter: module.chapter, title: module.title, status: view.job?.status || 'missing',
      ready: Boolean(view.graph && !view.stale), completedBatches: view.job?.completedBatches || 0, totalBatches: view.job?.totalBatches || 0,
      nodes: view.graph?.nodes.length || 0, edges: view.graph?.edges.length || 0, sources: view.graph?.processedSources || 0,
      excluded: view.graph?.excludedSources || 0, message: view.job?.message, errorCode: view.job?.errorCode, retries: retries.get(module.id) || 0 };
  }));
  const report = { updatedAt: new Date().toISOString(), completed: chapters.filter(c => c.ready).length, total: modules.length,
    completedBatches: chapters.reduce((sum, c) => sum + c.completedBatches, 0), totalBatches: chapters.reduce((sum, c) => sum + c.totalBatches, 0),
    nodes: chapters.reduce((sum, c) => sum + c.nodes, 0), edges: chapters.reduce((sum, c) => sum + c.edges, 0), chapters,
    blocker: balanceBlocked ? { code: 'MODEL_BALANCE', message: '模型账户余额不足，充值后可从检查点继续' } : undefined };
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  const summary = JSON.stringify({ completed: report.completed, total: report.total, batches: `${report.completedBatches}/${report.totalBatches}`,
    running: chapters.filter(c => ['extracting', 'validating'].includes(c.status)).map(c => c.id),
    failed: chapters.filter(c => c.status === 'failed').map(c => ({ id: c.id, message: c.message, retries: c.retries })) });
  if (summary !== last) { console.log(summary); last = summary; }
  if (report.completed === report.total) break;
  if (balanceBlocked && !chapters.some(c => ['queued', 'extracting', 'validating'].includes(c.status))) {
    process.exitCode = 1; break;
  }
  if (!chapters.some(c => ['queued', 'extracting', 'validating'].includes(c.status) || (c.status === 'failed' && c.retries < 3))) {
    process.exitCode = 1; break;
  }
  await new Promise(resolve => setTimeout(resolve, 10000));
}
