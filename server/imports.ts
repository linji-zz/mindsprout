import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CatalogChapter, CourseCatalog, ImportJob } from '../shared/types.ts';
import { AppError, root } from './config.ts';
import { EvidenceLibrary, type CourseIndex } from './evidence.ts';
import { ImportAgent, importReportSchema, validateImportReport, type ChapterReviewer, type ImportReview } from './import-agent.ts';

const execute = promisify(execFile);
export type ChapterExtractor = (moduleId: string, output: string) => Promise<CourseIndex>;
const extractChapter: ChapterExtractor = async (moduleId, output) => {
  try {
    await execute('python', [path.join(root, 'scripts/import_chapter.py'), '--chapter', moduleId, '--output', output],
      { cwd: root, timeout: 180000, maxBuffer: 1024 * 1024, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    return JSON.parse(readFileSync(output, 'utf8'));
  } catch { throw new AppError('IMPORT_EXTRACT_FAILED', '章节提取或页码核对失败，本章尚未发布；请检查教材和 Python 环境后重试。', 503); }
};

export function validateChapter(chapter: CourseIndex, expected: CatalogChapter, library: EvidenceLibrary) {
  const module = chapter.metadata.module;
  const [start, end] = expected.pdfPages;
  if (chapter.metadata.sha256 !== library.metadata.sha256 || module.id !== expected.id ||
      module.chapter !== expected.chapter || module.title !== expected.title ||
      JSON.stringify(module.pdfPages) !== JSON.stringify(expected.pdfPages) ||
      JSON.stringify(module.sections) !== JSON.stringify(expected.sections)) throw new AppError('IMPORT_INVALID', '暂存章节与教材目录或版本不一致。');
  if (chapter.metadata.pages.length !== end - start + 1 ||
      new Set(chapter.metadata.pages.map(p => p.pdfPage)).size !== end - start + 1 ||
      chapter.metadata.pages.some(p => p.pdfPage < start || p.pdfPage > end || !p.footerVerified || Number(p.printedPage) !== p.pdfPage - 20))
    throw new AppError('IMPORT_INVALID', '章节页码未逐页通过核对。');
  if (!chapter.chunks.length || new Set(chapter.chunks.map(c => c.id)).size !== chapter.chunks.length ||
      chapter.chunks.some(c => c.moduleId !== module.id || c.pdfPage < start || c.pdfPage > end || Number(c.printedPage) !== c.pdfPage - 20 ||
        !c.text || !Array.isArray(c.bbox) || c.bbox.length !== 4 || (c.usable && c.quality !== 'text') ||
        (c.section !== '章节导入' && !module.sections.includes(c.section)))) throw new AppError('IMPORT_INVALID', '章节片段缺失或定位不正确。');
  if (module.sections.some(section => !chapter.chunks.some(c => c.section === section)))
    throw new AppError('IMPORT_INVALID', '章节提取未覆盖目录中的全部节，尚未发布。');
}

export class ImportService {
  private jobs: ImportJob[];
  private work: Promise<void> = Promise.resolve();
  private running = false;
  private readonly jobPath: string;
  constructor(readonly library: EvidenceLibrary, readonly reviewer: ChapterReviewer = new ImportAgent(), readonly extract: ChapterExtractor = extractChapter) {
    this.jobPath = path.join(library.courseDir, 'import-jobs.json');
    this.jobs = existsSync(this.jobPath) ? JSON.parse(readFileSync(this.jobPath, 'utf8')) : [];
    for (const job of this.jobs) if (!['completed', 'failed'].includes(job.status)) {
      job.status = library.modules.some(m => m.id === job.moduleId) ? 'completed' : 'failed';
      job.message = job.status === 'completed' ? '章节已发布' : '服务重启，导入未完成，可重试。';
      job.updatedAt = new Date().toISOString();
    }
    if (this.jobs.length) this.save();
  }
  catalog(): CourseCatalog {
    const target = path.join(this.library.courseDir, 'catalog.json');
    if (!existsSync(target)) throw new AppError('CATALOG_MISSING', '教材目录尚未生成，请先运行 npm run prepare:course。', 503);
    const catalog = JSON.parse(readFileSync(target, 'utf8')) as { sha256: string; chapters: CatalogChapter[] };
    if (catalog.sha256 !== this.library.metadata.sha256) throw new AppError('TEXTBOOK_CHANGED', '教材目录与索引版本不一致。', 503);
    return { chapters: catalog.chapters.map(chapter => {
      const chunks = this.library.index.chunks.filter(c => c.moduleId === chapter.id && !c.retired);
      return { ...chapter, imported: this.library.modules.some(m => m.id === chapter.id), chunks: chunks.length, usableChunks: chunks.filter(c => c.usable).length };
    }), jobs: this.jobs.map(j => ({ ...j })) };
  }
  start(moduleIds: string[]) {
    const catalog = this.catalog();
    if (!moduleIds.length || moduleIds.some(id => !catalog.chapters.some(c => c.id === id))) throw new AppError('CHAPTER_INVALID', '请选择目录中的章节。');
    const selected: ImportJob[] = [];
    for (const moduleId of new Set(moduleIds)) {
      const chapter = catalog.chapters.find(c => c.id === moduleId)!;
      if (chapter.imported) continue;
      const active = this.jobs.find(j => j.moduleId === moduleId && !['completed', 'failed'].includes(j.status));
      if (active) { selected.push(active); continue; }
      const stamp = new Date().toISOString();
      const job: ImportJob = { id: randomUUID(), moduleId, title: `${chapter.chapter} ${chapter.title}`,
        status: 'queued', message: '等待导入', createdAt: stamp, updatedAt: stamp };
      this.jobs.push(job); selected.push(job);
    }
    this.save();
    if (!this.running && this.jobs.some(j => j.status === 'queued')) {
      this.running = true;
      this.work = this.drain().finally(() => { this.running = false; });
    }
    return selected.map(j => ({ ...j }));
  }
  idle() { return this.work; }
  private save() {
    mkdirSync(this.library.courseDir, { recursive: true });
    writeFileSync(this.jobPath + '.tmp', JSON.stringify(this.jobs, null, 2));
    renameSync(this.jobPath + '.tmp', this.jobPath);
  }
  private update(job: ImportJob, status: ImportJob['status'], message: string) {
    job.status = status; job.message = message; job.updatedAt = new Date().toISOString(); this.save();
  }
  private async drain() {
    for (;;) {
      const job = this.jobs.find(j => j.status === 'queued');
      if (!job) return;
      try {
        if (this.library.modules.some(m => m.id === job.moduleId)) { this.update(job, 'completed', '章节已发布'); continue; }
        const expected = this.catalog().chapters.find(c => c.id === job.moduleId)!;
        const stageDir = path.join(this.library.courseDir, 'staging'); mkdirSync(stageDir, { recursive: true });
        this.update(job, 'extracting', '正在提取原文、生成原页并核对页码');
        const chapter = await this.extract(job.moduleId, path.join(stageDir, `${job.id}.json`));
        validateChapter(chapter, expected, this.library);
        this.update(job, 'reviewing', 'Agent 正在整理章节主题和标记疑义');
        const review = await this.reviewer.review(chapter);
        this.update(job, 'validating', '正在核对目录覆盖、来源和可用片段');
        this.publish(chapter, review);
        job.chunks = chapter.chunks.length; job.usableChunks = chapter.chunks.filter(c => c.usable).length;
        this.update(job, 'completed', '章节已导入，可开始学习');
      } catch (error) {
        this.update(job, 'failed', error instanceof AppError ? error.message : '本章导入未通过校验，尚未发布；可重试。');
      }
    }
  }
  private publish(chapter: CourseIndex, review: ImportReview) {
    const report = importReportSchema.parse(review.report);
    validateImportReport(chapter, report);
    if (review.trace.skill !== 'chapter-import' || !review.trace.tools.includes('read_import_chapter')) throw new AppError('IMPORT_INVALID', '导入 Agent 未读取章节原文。');
    for (const [index, issue] of report.issues.entries()) {
      for (const id of issue.sourceIds) {
        const chunk = chapter.chunks.find(c => c.id === id)!;
        chunk.usable = false; chunk.quality = 'disputed';
        chapter.metadata.issues.push({ id: `agent-${index}-${id}`, pdfPage: chunk.pdfPage,
          printedPage: chunk.printedPage, kind: 'Agent 标记待核查', message: issue.reason });
      }
    }
    chapter.metadata.module = { ...chapter.metadata.module, summary: report.summary, topics: report.topics,
      importedAt: new Date().toISOString(), importTrace: review.trace };
    this.library.publish(chapter);
  }
}
