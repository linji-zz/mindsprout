import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphJob, KnowledgeEdge, KnowledgeGraph, KnowledgeGraphView, KnowledgeNode } from '../shared/knowledge-graph.ts';
import type { Source } from '../shared/types.ts';
import { AppError } from './config.ts';
import { EvidenceLibrary, type CourseIndex } from './evidence.ts';
import { KnowledgeGraphAgent, validateGraphExtraction, type GraphBatch, type GraphBatchResult, type GraphExtractor, type GraphGlossaryEntry } from './graph-agent.ts';

interface GraphWork { job: GraphJob; fingerprint: string; snapshot: CourseIndex; completed: Record<string, GraphBatchResult> }
interface GraphState { version: 1; jobs: GraphWork[]; graphs: KnowledgeGraph[] }
const stamp = () => new Date().toISOString();
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function chapterFingerprint(chapter: CourseIndex) {
  return hash({ sha256: chapter.metadata.sha256, title: chapter.metadata.title, edition: chapter.metadata.edition,
    module: chapter.metadata.module, pages: chapter.metadata.pages, issues: chapter.metadata.issues, chunks: chapter.chunks });
}

export function graphBatches(chapter: CourseIndex, maxCharacters = 7000): GraphBatch[] {
  const groups = new Map<string, CourseIndex['chunks']>();
  for (const chunk of chapter.chunks) if (chunk.usable && !chunk.retired) {
    if (!groups.has(chunk.section)) groups.set(chunk.section, []);
    groups.get(chunk.section)!.push(chunk);
  }
  const batches: GraphBatch[] = [];
  for (const [section, chunks] of groups) {
    let current: CourseIndex['chunks'] = [], size = 0;
    const flush = () => {
      if (current.length) batches.push({ id: hash({ section, chunks: current }).slice(0, 24), section, chunks: current });
      current = []; size = 0;
    };
    for (const chunk of chunks) {
      if (current.length && size + chunk.text.length > maxCharacters) flush();
      current.push(chunk); size += chunk.text.length;
    }
    flush();
  }
  return batches;
}

const nameKey = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const unique = <T>(items: T[]) => [...new Set(items)];
function mergeSources(a: Source[], b: Source[]) {
  return [...new Map([...a, ...b].map(source => [`${source.sourceId}:${source.quote}`, source])).values()];
}

export function assembleGraph(chapter: EvidenceLibrary, batches: GraphBatch[], results: Record<string, GraphBatchResult>, id: string): KnowledgeGraph {
  const nodes: KnowledgeNode[] = [], edges: KnowledgeEdge[] = [];
  const sections = unique([...chapter.metadata.module.sections, ...chapter.index.chunks.map(c => c.section)])
    .map(name => ({ name, sourceCount: chapter.index.chunks.filter(c => c.section === name && c.usable && !c.retired).length,
      excludedCount: chapter.index.chunks.filter(c => c.section === name && (!c.usable || c.retired)).length, summaries: [] as string[] }));
  const notes: KnowledgeGraph['notes'] = [];
  const tools: string[] = []; let durationMs = 0;
  for (const batch of batches) {
    const result = results[batch.id];
    if (!result || result.trace.skill !== 'knowledge-graph' || !result.trace.tools.includes('read_graph_batch'))
      throw new AppError('GRAPH_INVALID', '章节存在未完成的知识提取，尚未发布。', 502);
    const report = validateGraphExtraction(chapter, batch, result.output);
    sections.find(s => s.name === batch.section)!.summaries.push(report.summary);
    notes.push(...report.notes.map(note => {
      const refs = note.sourceIds.map(sourceId => ({ sourceId, quote: chapter.read(sourceId).text.slice(0, 160) }))
        .filter(ref => ref.quote.normalize('NFKC').replace(/\s+/g, '').length >= 8);
      return { ...note, section: batch.section, sources: refs.length ? chapter.validate(refs) : [] };
    }));
    tools.push(...result.trace.tools); durationMs += result.trace.durationMs;
    const local = new Map<string, string>();
    for (const entry of report.nodes) {
      const names = new Set([entry.label, ...entry.aliases].map(nameKey));
      // Exact names or explicitly supplied synonyms only; ambiguous aliases stay separate.
      const matches = nodes.filter(node => node.kind === entry.kind && [node.label, ...node.aliases].some(name => names.has(nameKey(name))));
      const sources = chapter.validate(entry.citations);
      let node: KnowledgeNode;
      if (matches.length === 1) {
        node = matches[0];
        node.aliases = unique([...node.aliases, entry.label, ...entry.aliases]).filter(name => nameKey(name) !== nameKey(node.label));
        node.sections = unique([...node.sections, batch.section]); node.sources = mergeSources(node.sources, sources);
        node.core ||= entry.core;
        if (!node.description.includes(entry.description)) node.description += `\n${entry.description}`;
      } else {
        node = { id: `n${nodes.length + 1}`, label: entry.label, aliases: unique(entry.aliases).filter(name => nameKey(name) !== nameKey(entry.label)),
          kind: entry.kind, description: entry.description, core: entry.core, sections: [batch.section], sources };
        nodes.push(node);
      }
      local.set(entry.id, node.id);
    }
    for (const entry of report.edges) {
      const from = local.get(entry.from)!, to = local.get(entry.to)!;
      if (from === to) continue;
      const sources = chapter.validate(entry.citations);
      const found = edges.find(edge => edge.from === from && edge.to === to && nameKey(edge.label) === nameKey(entry.label));
      if (found) {
        found.sources = mergeSources(found.sources, sources); found.sections = unique([...found.sections, batch.section]);
        if (!found.description.includes(entry.description)) found.description += `\n${entry.description}`;
      } else edges.push({ id: `e${edges.length + 1}`, from, to, label: entry.label, description: entry.description, sections: [batch.section], sources });
    }
  }
  if (!nodes.length) throw new AppError('GRAPH_EMPTY', '本章没有可提取的可靠知识点，尚未发布。', 409);
  const degree = (id: string) => edges.filter(e => e.from === id || e.to === id).length;
  const overviewNodeIds: string[] = [];
  for (let round = 0; round < 2 && overviewNodeIds.length < 20; round++) for (const section of sections) {
    const candidate = nodes.filter(n => n.sections.includes(section.name) && !overviewNodeIds.includes(n.id))
      .sort((a, b) => Number(b.core) - Number(a.core) || degree(b.id) - degree(a.id))[0];
    if (candidate && overviewNodeIds.length < 20) overviewNodeIds.push(candidate.id);
  }
  // Show a supported connection for overview concepts where space permits.
  for (const edge of edges) if (overviewNodeIds.length < 24) {
    const a = overviewNodeIds.includes(edge.from), b = overviewNodeIds.includes(edge.to);
    if (a !== b) overviewNodeIds.push(a ? edge.to : edge.from);
  }
  return { id, moduleId: chapter.metadata.module.id, module: structuredClone(chapter.metadata.module), createdAt: stamp(),
    fingerprint: chapterFingerprint(chapter.index), textbookSha256: chapter.metadata.sha256, nodes, edges, overviewNodeIds, sections, notes,
    processedSources: chapter.index.chunks.filter(c => c.usable && !c.retired).length, excludedSources: chapter.index.chunks.filter(c => !c.usable || c.retired).length,
    trace: { skill: 'knowledge-graph', tools, durationMs }, reading: { module: structuredClone(chapter.metadata.module),
      pages: chapter.metadata.pages.map(({ pdfPage, printedPage }) => ({ pdfPage, printedPage })).sort((a, b) => a.pdfPage - b.pdfPage) } };
}

export class KnowledgeGraphService {
  private state: GraphState;
  private running = 0;
  private work: Promise<void> = Promise.resolve();
  private statePath: string;
  constructor(readonly library: EvidenceLibrary, readonly extractor: GraphExtractor = new KnowledgeGraphAgent(),
    readonly directory = path.join(library.courseDir, 'knowledge-graphs'), readonly concurrency = 1) {
    this.statePath = path.join(directory, 'state.json');
    this.state = existsSync(this.statePath) ? JSON.parse(readFileSync(this.statePath, 'utf8')) : { version: 1, jobs: [], graphs: [] };
    if (this.state.version !== 1) throw new AppError('GRAPH_STORE', '知识图谱存储版本不兼容。', 503);
    for (const item of this.state.jobs) if (!['completed', 'failed'].includes(item.job.status)) {
      item.job.status = 'failed'; item.job.message = '服务已重启，提取进度已保存，可继续重试。'; item.job.updatedAt = stamp();
    }
    if (this.state.jobs.length) this.save();
  }
  view(moduleId: string): KnowledgeGraphView {
    const fingerprint = chapterFingerprint(this.library.forModule(moduleId).index);
    const item = this.state.jobs.findLast(item => item.job.moduleId === moduleId);
    const graph = this.state.graphs.findLast(graph => graph.moduleId === moduleId);
    return structuredClone({ graph, job: item?.job, stale: Boolean(graph && graph.fingerprint !== fingerprint),
      canRetry: Boolean(item?.job.status === 'failed' && item.fingerprint === fingerprint) });
  }
  start(moduleId: string, retryJobId?: string): GraphJob {
    const snapshot = structuredClone(this.library.forModule(moduleId).index), fingerprint = chapterFingerprint(snapshot);
    const active = this.state.jobs.find(item => item.job.moduleId === moduleId && !['completed', 'failed'].includes(item.job.status));
    if (active) return structuredClone(active.job);
    let item: GraphWork;
    if (retryJobId) {
      const previous = this.state.jobs.find(item => item.job.id === retryJobId && item.job.moduleId === moduleId);
      if (!previous || previous.job.status !== 'failed') throw new AppError('GRAPH_RETRY', '该知识图谱任务不可重试。', 409);
      if (previous.fingerprint !== fingerprint) throw new AppError('GRAPH_CHANGED', '教材内容已更新，请重新生成图谱。', 409);
      item = previous; item.job.status = 'queued'; item.job.message = '等待继续提取，已完成的批次将保留'; item.job.updatedAt = stamp(); item.job.errorCode = undefined;
    } else {
      const batches = graphBatches(snapshot);
      if (!batches.length) throw new AppError('GRAPH_EMPTY', '本章没有可用正文，暂不能生成知识图谱。', 409);
      const names = unique([...snapshot.metadata.module.sections, ...snapshot.chunks.map(c => c.section)]);
      const job: GraphJob = { id: randomUUID(), moduleId, title: `${snapshot.metadata.module.chapter} ${snapshot.metadata.module.title}`,
        status: 'queued', message: '等待提取章节知识', createdAt: stamp(), updatedAt: stamp(), completedBatches: 0, totalBatches: batches.length,
        processedSources: 0, totalSources: snapshot.chunks.filter(c => c.usable && !c.retired).length, excludedSources: snapshot.chunks.filter(c => !c.usable || c.retired).length,
        sections: names.map(name => ({ name, completedBatches: 0, totalBatches: batches.filter(b => b.section === name).length,
          sourceCount: snapshot.chunks.filter(c => c.usable && !c.retired && c.section === name).length, excludedCount: snapshot.chunks.filter(c => (!c.usable || c.retired) && c.section === name).length })) };
      item = { job, fingerprint, snapshot, completed: {} }; this.state.jobs.push(item);
    }
    this.save();
    while (this.running < Math.max(1, Math.min(8, this.concurrency)) && this.state.jobs.some(item => item.job.status === 'queued')) {
      this.running++;
      const worker = this.drain().finally(() => { this.running--; });
      this.work = Promise.all([this.work, worker]).then(() => undefined);
    }
    return structuredClone(item.job);
  }
  idle() { return this.work; }
  version(id: string) {
    const graph = this.state.graphs.find(graph => graph.id === id);
    if (!graph) throw new AppError('GRAPH_NOT_FOUND', '知识图谱版本不存在。', 404);
    return structuredClone(graph);
  }
  pagePath(id: string, page: number) {
    const graph = this.version(id);
    const target = path.join(this.directory, 'versions', graph.id, 'pages', `${page}.png`);
    if (!graph.reading.pages.some(p => p.pdfPage === page) || !existsSync(target))
      throw new AppError('PAGE_UNAVAILABLE', '此版本未保存该原页图像，可查看保留的引用摘录。', 404);
    return target;
  }
  private save() {
    mkdirSync(this.directory, { recursive: true });
    writeFileSync(this.statePath + '.tmp', JSON.stringify(this.state)); renameSync(this.statePath + '.tmp', this.statePath);
  }
  private update(item: GraphWork, status: GraphJob['status'], message: string) {
    item.job.status = status; item.job.message = message; item.job.updatedAt = stamp(); this.save();
  }
  private async drain() {
    for (;;) {
      const item = this.state.jobs.find(item => item.job.status === 'queued');
      if (!item) return;
      try {
        const chapter = new EvidenceLibrary(item.snapshot, this.library.courseDir), batches = graphBatches(item.snapshot);
        this.update(item, 'extracting', 'Agent 正在提取章节知识');
        for (const batch of batches) {
          if (item.completed[batch.id]) continue;
          item.job.currentSection = batch.section;
          this.update(item, 'extracting', `正在提取「${batch.section}」 · ${item.job.completedBatches + 1} / ${batches.length} 批`);
          const glossary: GraphGlossaryEntry[] = Object.values(item.completed).flatMap(result => result.output.nodes)
            .map(({ label, aliases, kind }) => ({ label, aliases, kind }));
          const result = await this.extractor.extract(chapter, batch, [...new Map(glossary.map(n => [`${n.kind}:${nameKey(n.label)}`, n])).values()]);
          if (result.trace.skill !== 'knowledge-graph' || !result.trace.tools.includes('read_graph_batch'))
            throw new AppError('GRAPH_INVALID', '知识提取 Agent 未读取本批原文，尚未发布。', 502);
          result.output = validateGraphExtraction(chapter, batch, result.output);
          item.completed[batch.id] = result; item.job.completedBatches++;
          item.job.processedSources += batch.chunks.length;
          item.job.sections.find(section => section.name === batch.section)!.completedBatches++;
          this.update(item, 'extracting', `已保存 ${item.job.completedBatches} / ${batches.length} 批提取进度`);
        }
        this.update(item, 'validating', '正在合并同义概念，核对整章覆盖与原文引用');
        if (chapterFingerprint(this.library.forModule(item.job.moduleId).index) !== item.fingerprint)
          throw new AppError('GRAPH_CHANGED', '生成期间教材已更新，请按最新教材重新生成。', 409);
        const graph = assembleGraph(chapter, batches, item.completed, item.job.id);
        const archive = path.join(this.directory, 'versions', graph.id, 'pages'); mkdirSync(archive, { recursive: true });
        for (const page of graph.reading.pages) {
          const source = path.join(this.library.courseDir, 'pages', `${page.pdfPage}.png`);
          if (existsSync(source)) copyFileSync(source, path.join(archive, `${page.pdfPage}.png`));
        }
        // The graph and completed status are published in one atomic state replacement.
        this.state.graphs.push(graph); item.job.currentSection = undefined;
        this.update(item, 'completed', `已生成 ${graph.nodes.length} 个知识点、${graph.edges.length} 条关系，覆盖 ${graph.sections.filter(s => s.sourceCount).length} 个小节`);
      } catch (error) {
        item.job.errorCode = error instanceof AppError ? error.code : undefined;
        this.update(item, 'failed', error instanceof AppError ? error.message : '本次知识提取未完成，已保存进度，可重试。');
      }
    }
  }
}
