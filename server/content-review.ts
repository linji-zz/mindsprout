import { createHash, randomUUID } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AppError, config } from './config.ts';
import { EvidenceLibrary, type Chunk } from './evidence.ts';
import { VisualReviewAgent, type VisualReviewer, type VisualReviewInput } from './visual-review-agent.ts';
import type { ContentObject, PageExtraction, ReviewOverview, ReviewPage, ReviewVersion, Verification } from '../shared/content-review.ts';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const stamp = () => new Date().toISOString();
function atomic(file: string, value: unknown) { writeFileSync(file + '.tmp', JSON.stringify(value, null, 2)); renameSync(file + '.tmp', file); }
export function objectText(object: ContentObject) {
  return [object.title, object.transcription,
    object.headers.length ? [object.headers.join(' | '), ...object.rows.map(row => row.join(' | '))].join('\n') : '',
    object.expression, ...object.variables, object.units.length ? `单位：${object.units.join('；')}` : '',
    object.conditions ? `适用条件：${object.conditions}` : '', object.notes].filter(Boolean).join('\n');
}
export function validateReview(input: VisualReviewInput, extraction: PageExtraction, verification: Verification) {
  // Accept an unambiguous, complete 1-based enumeration; never infer missing checks.
  if (verification.objects.length === extraction.objects.length && verification.objects.length &&
    new Set(verification.objects.map(o => o.index)).size === extraction.objects.length &&
    verification.objects.every(o => o.index >= 1 && o.index <= extraction.objects.length)) verification.objects.forEach(o => o.index--);
  if (verification.objects.length !== extraction.objects.length || new Set(verification.objects.map(o => o.index)).size !== extraction.objects.length ||
    verification.objects.some(o => o.index >= extraction.objects.length)) throw new AppError('REVIEW_INVALID', '独立复核未逐项覆盖全部对象。');
  const ids = new Set(input.chunks.map(c => c.id));
  for (const object of extraction.objects) {
    if (object.bbox[2] <= object.bbox[0] || object.bbox[3] <= object.bbox[1] || object.sourceIds.some(id => !ids.has(id)))
      throw new AppError('REVIEW_INVALID', '复核对象的位置或来源不正确。');
    if (object.section && !input.sections.includes(object.section) && object.section !== '章节导入')
      throw new AppError('REVIEW_INVALID', '复核对象不属于本章目录。');
  }
}
export class ContentReviewService {
  private pages: ReviewPage[];
  private versions = new Map<string, ReviewVersion>();
  private active = 0;
  private paused = false;
  private directory: string;
  private ownsLock = false;
  constructor(readonly library: EvidenceLibrary, readonly reviewer: VisualReviewer = new VisualReviewAgent(), readonly concurrency = 6) {
    this.directory = path.join(library.courseDir, 'content-reviews'); mkdirSync(path.join(this.directory, 'versions'), { recursive: true });
    const stateFile = path.join(this.directory, 'state.json');
    const saved = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) as { sha256: string; pages: ReviewPage[] } : undefined;
    this.pages = saved?.sha256 === library.metadata.sha256 ? saved.pages : library.metadata.pages.map(p => ({ pdfPage: p.pdfPage, printedPage: p.printedPage,
      moduleId: library.modules.find(m => p.pdfPage >= m.pdfPages[0] && p.pdfPage <= m.pdfPages[1])!.id, status: 'pending' }));
    const external = this.ownerAlive();
    if (!external) this.pages.forEach(page => { if (page.status === 'running' || page.status === 'queued') { page.status = 'failed'; page.error = '服务已重启，可继续复核。'; } });
    // Versions are immutable; retain the ledger's previous results after interruption.
    for (const page of this.pages) if (page.versionId) this.getVersion(page.versionId);
    if (!external) this.save();
  }
  private ownerAlive() {
    const file = path.join(this.directory, 'owner.json');
    if (!existsSync(file)) return false;
    try { const owner = JSON.parse(readFileSync(file, 'utf8')); process.kill(owner.pid, 0); return true; } catch { return false; }
  }
  private acquire() {
    if (this.ownsLock) return;
    const file = path.join(this.directory, 'owner.json');
    if (this.ownerAlive()) throw new AppError('REVIEW_BUSY', '另一个进程正在复核教材，请完成后再试。', 409);
    if (existsSync(file)) unlinkSync(file);
    try { const fd = openSync(file, 'wx'); writeFileSync(fd, JSON.stringify({ pid: process.pid })); closeSync(fd); this.ownsLock = true; }
    catch { throw new AppError('REVIEW_BUSY', '复核任务已由其他进程启动。', 409); }
  }
  private release() { if (this.ownsLock) { unlinkSync(path.join(this.directory, 'owner.json')); this.ownsLock = false; } }
  private save() { atomic(path.join(this.directory, 'state.json'), { sha256: this.library.metadata.sha256, pages: this.pages }); }
  getVersion(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new AppError('NOT_FOUND', '复核版本不存在。', 404);
    if (!this.versions.has(id)) {
      const file = path.join(this.directory, 'versions', `${id}.json`);
      if (!existsSync(file)) throw new AppError('NOT_FOUND', '复核版本不存在。', 404);
      this.versions.set(id, JSON.parse(readFileSync(file, 'utf8')));
    }
    return this.versions.get(id)!;
  }
  pageImage(versionId: string, pdfPage: number) {
    const version = this.getVersion(versionId);
    if (version.pdfPage !== pdfPage) throw new AppError('PAGE_UNAVAILABLE', '该页不属于指定复核版本。', 404);
    const folder = path.join(this.directory, 'images'); mkdirSync(folder, { recursive: true });
    const target = path.join(folder, `${version.imageHash}.png`);
    if (!existsSync(target)) {
      const source = path.join(this.library.courseDir, 'pages', `${pdfPage}.png`);
      if (hash(readFileSync(source)) !== version.imageHash) throw new AppError('PAGE_UNAVAILABLE', '原页图像已变化，无法使用当前图像代替归档。', 409);
      copyFileSync(source, target);
    }
    return target;
  }
  overview(moduleId?: string): ReviewOverview {
    if (!this.ownsLock && this.ownerAlive()) this.pages = JSON.parse(readFileSync(path.join(this.directory, 'state.json'), 'utf8')).pages;
    const pages = this.pages.filter(p => !moduleId || p.moduleId === moduleId);
    const objects = pages.flatMap(p => p.versionId ? this.getVersion(p.versionId).objects : []);
    return { pages: pages.map(page => { const version = page.versionId ? this.getVersion(page.versionId) : undefined; return { ...page,
      ...(version ? { coverageComplete: version.verification.coverageComplete, verifiedObjects: version.objects.filter(o => o.status === 'verified').length,
        unresolvedObjects: version.objects.filter(o => o.status === 'unresolved').length } : {}) }; }), total: pages.length, completed: pages.filter(p => p.status === 'completed').length,
      failed: pages.filter(p => p.status === 'failed').length, running: pages.filter(p => ['queued', 'running'].includes(p.status)).length,
      objects: objects.length, verified: objects.filter(o => o.status === 'verified').length, unresolved: objects.filter(o => o.status !== 'verified').length,
      coverageGaps: pages.filter(p => p.versionId && !this.getVersion(p.versionId).verification.coverageComplete).length };
  }
  page(pdfPage: number) {
    const page = this.pages.find(p => p.pdfPage === pdfPage);
    if (!page) throw new AppError('PAGE_UNAVAILABLE', '该页不在已导入教材中。', 404);
    return { page: { ...page }, version: page.versionId ? this.getVersion(page.versionId) : undefined };
  }
  start(options: { moduleId?: string; pdfPages?: number[]; correction?: string; force?: boolean } = {}) {
    if (options.moduleId) this.library.forModule(options.moduleId);
    if (options.pdfPages?.some(n => !this.pages.some(p => p.pdfPage === n))) throw new AppError('PAGE_UNAVAILABLE', '部分页码不在教材中。', 404);
    if (options.correction && options.pdfPages?.length !== 1) throw new AppError('REVIEW_INVALID', '纠正建议须对应一页。');
    this.acquire();
    this.paused = false;
    for (const page of this.pages.filter(p => (!options.moduleId || p.moduleId === options.moduleId) && (!options.pdfPages || options.pdfPages.includes(p.pdfPage)))) {
      if (['queued', 'running'].includes(page.status) || (!options.force && page.status === 'completed')) continue;
      page.status = 'queued'; page.error = undefined; page.correction = options.correction; page.updatedAt = stamp();
    }
    this.save(); this.drain(); if (!this.active) this.release(); return this.overview(options.moduleId);
  }
  pause() {
    if (!this.ownsLock && this.ownerAlive()) throw new AppError('REVIEW_BUSY', '复核由其他进程运行，请在启动任务的进程中暂停。', 409);
    this.paused = true;
    this.pages.filter(p => p.status === 'queued').forEach(p => { p.status = p.versionId ? 'completed' : 'pending'; p.updatedAt = stamp(); });
    this.save(); return this.overview();
  }
  private drain() {
    while (!this.paused && this.active < this.concurrency) {
      const page = this.pages.find(p => p.status === 'queued'); if (!page) break;
      page.status = 'running'; this.active++; this.save();
      void this.run(page).finally(() => { this.active--; this.drain(); if (!this.active) this.release(); });
    }
  }
  private async run(page: ReviewPage) {
    const started = Date.now();
    try {
      const module = this.library.modules.find(m => m.id === page.moduleId)!;
      const chunks = this.library.index.chunks.filter(c => c.pdfPage === page.pdfPage && !c.reviewVersionId).map(({ retired: _retired, ...c }) => c);
      const imagePath = path.join(this.library.courseDir, 'pages', `${page.pdfPage}.png`);
      const nextImage = path.join(this.library.courseDir, 'pages', `${page.pdfPage + 1}.png`);
      const input: VisualReviewInput = { pdfPage: page.pdfPage, imagePath,
        ...(page.pdfPage < module.pdfPages[1] && existsSync(nextImage) ? { nextImagePath: nextImage } : {}),
        sections: module.sections, section: chunks.find(c => c.section !== '章节导入')?.section || '章节导入', chunks, correction: page.correction };
      const imageHash = hash(readFileSync(imagePath));
      const fingerprint = hash(JSON.stringify({ sha256: this.library.metadata.sha256, imageHash, chunks, revision: 1 }));
      const candidateFile = path.join(this.directory, `candidate-${page.pdfPage}.json`);
      const candidate = existsSync(candidateFile) ? JSON.parse(readFileSync(candidateFile, 'utf8')) as { fingerprint: string; correction?: string; extraction: PageExtraction } : undefined;
      let extraction = candidate?.fingerprint === fingerprint && candidate.correction === page.correction ? candidate.extraction : await this.reviewer.extract(input);
      try { validateReview(input, extraction, { coverageComplete: true, coverageIssue: '', objects: extraction.objects.map((_, index) => ({ index, matchesOriginal: true, structureCorrect: true, numbersUnitsCorrect: true, issue: '' })) }); }
      catch { extraction = await this.reviewer.extract({ ...input, correction: `${input.correction || ''}\n上次候选位置或来源校验失败。bbox为0–1坐标并须有正面积，sourceIds只逐字复制给定片段id；没有对应片段时用空数组，由原图位置作为来源。` }); }
      atomic(candidateFile, { fingerprint, correction: page.correction, extraction });
      let verification = await this.reviewer.verify(input, extraction);
      if (!verification.coverageComplete) {
        extraction = await this.reviewer.extract({ ...input, correction: `${input.correction || ''}\n独立复核发现遗漏：${verification.coverageIssue}。补齐原图能支持的对象，普通可用正文、标题和页码不需要单列。` });
        atomic(candidateFile, { fingerprint, correction: page.correction, extraction });
        verification = await this.reviewer.verify(input, extraction);
      }
      atomic(path.join(this.directory, `verification-${page.pdfPage}.json`), verification);
      validateReview(input, extraction, verification);
      const id = randomUUID();
      const objects: ReviewVersion['objects'] = extraction.objects.map((object, index) => {
        const check = verification.objects.find(o => o.index === index)!;
        let reason = [object.issue, check.issue].filter(Boolean).join('；');
        let valid = object.complete && check.matchesOriginal && check.structureCorrect && check.numbersUnitsCorrect;
        if (object.kind === 'table' && (!object.headers.length || !object.rows.length || object.rows.some(r => r.length !== object.headers.length))) { valid = false; reason ||= '表格行列结构不完整。'; }
        if (object.kind === 'formula' && !object.expression.trim()) { valid = false; reason ||= '公式表达式缺失。'; }
        try { this.library.validateTeachingContent({ blocks: [{ text: objectText(object) }] }); }
        catch { valid = false; reason = '相关公式属于已有教材疑义，保留原文，暂停用于出题和判分。'; }
        const protectedPage = this.library.metadata.issues.some(i => i.pdfPage === page.pdfPage && i.kind === '教材疑义');
        if (protectedPage && object.sourceIds.some(s => chunks.find(c => c.id === s)?.quality === 'disputed')) { valid = false; reason ||= '本项涉及已有教材疑义，教材内尚不能裁定。'; }
        return { ...object, id: `${id}:${index}`, status: valid ? 'verified' : 'unresolved', reason: valid ? '' : reason || '原页复核尚未通过。', ...(valid ? { sourceId: `review-p${page.pdfPage}-${id}-${index}` } : {}) };
      });
      const version: ReviewVersion = { id, pdfPage: page.pdfPage, moduleId: page.moduleId, createdAt: stamp(), fingerprint, imageHash,
        correction: page.correction, previousVersionId: page.versionId, extraction, verification, objects, model: config.modelId, durationMs: Date.now() - started };
      atomic(path.join(this.directory, 'versions', `${id}.json`), version); this.versions.set(id, version);
      this.pageImage(id, page.pdfPage);
      this.publish(version);
      page.versionId = id; page.status = 'completed'; page.coverageComplete = verification.coverageComplete; page.error = undefined;
    } catch (error) {
      atomic(path.join(this.directory, `failure-${page.pdfPage}.json`), { updatedAt: stamp(), message: error instanceof Error ? error.message.slice(0, 5000) : '未知错误' });
      page.status = 'failed'; page.error = error instanceof AppError ? error.message : '原页复核结果未通过格式或来源检查，可重试。';
      if (error instanceof AppError && error.code === 'MODEL_BALANCE') {
        this.paused = true;
        this.pages.filter(p => p.status === 'queued').forEach(p => { p.status = 'failed'; p.error = '模型余额不足，任务已停止，可补充后继续。'; });
      }
    } finally { page.updatedAt = stamp(); this.save(); }
  }
  private reviewChunks(version: ReviewVersion): Chunk[] {
    const module = this.library.modules.find(m => m.id === version.moduleId)!;
    const page = this.library.metadata.pages.find(p => p.pdfPage === version.pdfPage)!;
    const dimensions = { width: page.width || 595, height: page.height || 842 };
    return version.objects.filter(o => o.status === 'verified').map(o => ({ id: o.sourceId!, moduleId: module.id,
      chapter: `${module.chapter} ${module.title}`, section: o.section || '章节导入', sectionLabel: o.section || module.title,
      pdfPage: page.pdfPage, printedPage: page.printedPage, text: objectText(o),
      bbox: o.bbox.map((n, i) => n * (i % 2 ? dimensions.height : dimensions.width)), quality: 'reviewed', usable: true,
      reviewVersionId: version.id, contentKind: o.kind }));
  }
  private replacedSources(version: ReviewVersion) {
    const page = this.library.metadata.pages.find(p => p.pdfPage === version.pdfPage)!;
    const original = this.library.index.chunks.filter(c => c.pdfPage === page.pdfPage && !c.reviewVersionId);
    const explicit = new Set(version.objects.flatMap(o => o.sourceIds));
    return original.filter(chunk => explicit.has(chunk.id) || version.objects.some(object => {
      const box = object.bbox.map((n, i) => n * (i % 2 ? page.height || 842 : page.width || 595));
      const intersection = Math.max(0, Math.min(box[2], chunk.bbox[2]) - Math.max(box[0], chunk.bbox[0])) * Math.max(0, Math.min(box[3], chunk.bbox[3]) - Math.max(box[1], chunk.bbox[1]));
      const area = Math.min((box[2] - box[0]) * (box[3] - box[1]), (chunk.bbox[2] - chunk.bbox[0]) * (chunk.bbox[3] - chunk.bbox[1]));
      return area > 0 && intersection / area > .4;
    })).map(c => c.id);
  }
  reconcile() {
    const current = this.pages.filter(p => p.versionId).map(p => this.getVersion(p.versionId!));
    const chunks = current.flatMap(v => this.reviewChunks(v));
    const ids = new Set(chunks.map(c => c.id));
    const superseded = this.library.index.chunks.filter(c => c.reviewVersionId && !ids.has(c.id)).map(c => c.id);
    this.library.publishReviewed(chunks, [...superseded, ...current.flatMap(v => this.replacedSources(v))], true);
  }
  private publish(version: ReviewVersion) {
    const chunks = this.reviewChunks(version);
    const superseded = this.library.index.chunks.filter(c => c.pdfPage === version.pdfPage && c.reviewVersionId && !c.retired).map(c => c.id);
    const replaced = this.replacedSources(version);
    this.library.publishReviewed(chunks, [...superseded, ...replaced]);
  }
}
