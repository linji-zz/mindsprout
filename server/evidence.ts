import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Citation, CourseInfo, Source } from '../shared/types.ts';
import { AppError, root } from './config.ts';

export interface Chunk {
  id: string; moduleId: string; chapter: string; section: string; sectionLabel: string;
  pdfPage: number; printedPage: string; text: string; bbox: number[]; quality: string; usable: boolean;
  retired?: boolean; reviewVersionId?: string; contentKind?: string;
}
export interface CourseIndex { metadata: CourseInfo & { relativePdfPath: string; pages: { pdfPage: number; printedPage: string; footerVerified: boolean; width?: number; height?: number }[] }; chunks: Chunk[] }
export const normalizeQuote = (text: string) => text.normalize('NFKC').replace(/\s+/g, '');

function terms(query: string) {
  const words = query.toLowerCase().match(/[a-z\d]+|[\u3400-\u9fff]+/g) || [];
  return [...new Set(words.flatMap(word => word.length > 2 && /[\u3400-\u9fff]/.test(word)
    ? [word, ...Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))] : [word]))];
}
export class EvidenceLibrary {
  index: CourseIndex;
  revision = 0;
  byId: Map<string, Chunk>;
  constructor(index?: CourseIndex, readonly courseDir = path.join(root, 'data/course')) {
    this.index = index || JSON.parse(readFileSync(path.join(courseDir, 'index.json'), 'utf8'));
    if (!index && existsSync(path.join(courseDir, 'reviewed-evidence.json'))) {
      const overlay = JSON.parse(readFileSync(path.join(courseDir, 'reviewed-evidence.json'), 'utf8')) as { sha256: string; chunks: Chunk[]; retiredIds: string[] };
      if (overlay.sha256 === this.index.metadata.sha256) {
        const retired = new Set(overlay.retiredIds);
        this.index.chunks = [...this.index.chunks.map(c => ({ ...c, ...(retired.has(c.id) ? { retired: true } : {}) })), ...overlay.chunks];
      }
    }
    if (!index && createHash('sha256').update(readFileSync(this.pdfPath)).digest('hex') !== this.metadata.sha256)
      throw new AppError('TEXTBOOK_CHANGED', '教材文件已变化，请重新运行 npm run prepare:course 核对并建立索引。', 503);
    this.byId = new Map(this.index.chunks.map(x => [x.id, x]));
  }
  get metadata() { return this.index.metadata; }
  publishReviewed(chunks: Chunk[], retireIds: string[], resetRetired = false) {
    const retired = new Set([...(resetRetired ? [] : this.index.chunks.filter(c => c.retired).map(c => c.id)), ...retireIds]);
    const incoming = new Map(chunks.map(c => [c.id, c]));
    const next = [...this.index.chunks.filter(c => !incoming.has(c.id)), ...chunks].map(({ retired: _previous, ...c }) => ({ ...c, ...(retired.has(c.id) ? { retired: true } : {}) }));
    const target = path.join(this.courseDir, 'reviewed-evidence.json');
    writeFileSync(target + '.tmp', JSON.stringify({ sha256: this.metadata.sha256, chunks: next.filter(c => c.reviewVersionId), retiredIds: [...retired] }, null, 2));
    renameSync(target + '.tmp', target);
    this.index.chunks = next; this.byId = new Map(next.map(c => [c.id, c])); this.revision++;
  }
  get modules() { return this.metadata.modules || [this.metadata.module]; }
  forModule(moduleId: string) {
    const module = this.modules.find(m => m.id === moduleId);
    if (!module) throw new AppError('CHAPTER_UNAVAILABLE', '该章节尚未导入，请先在教材导入中完成导入。', 409);
    const [start, end] = module.pdfPages;
    return new EvidenceLibrary({ metadata: { ...this.metadata, module, modules: [module],
      pages: this.metadata.pages.filter(p => p.pdfPage >= start && p.pdfPage <= end),
      issues: this.metadata.issues.filter(i => i.pdfPage >= start && i.pdfPage <= end) },
      chunks: this.index.chunks.filter(c => c.moduleId === moduleId) }, this.courseDir);
  }
  publish(chapter: CourseIndex) {
    if (chapter.metadata.sha256 !== this.metadata.sha256) throw new AppError('TEXTBOOK_CHANGED', '教材版本不一致，请重新提取章节。', 409);
    const module = chapter.metadata.module;
    if (this.modules.some(m => m.id === module.id)) return;
    const next: CourseIndex = { metadata: { ...this.metadata,
      modules: [...this.modules, module].sort((a, b) => a.pdfPages[0] - b.pdfPages[0]),
      pages: [...this.metadata.pages, ...chapter.metadata.pages].sort((a, b) => a.pdfPage - b.pdfPage),
      issues: [...this.metadata.issues, ...chapter.metadata.issues] }, chunks: [...this.index.chunks, ...chapter.chunks] };
    if (new Set(next.chunks.map(c => c.id)).size !== next.chunks.length) throw new AppError('IMPORT_INVALID', '章节来源标识重复，未发布。');
    const target = path.join(this.courseDir, 'index.json');
    writeFileSync(target + '.tmp', JSON.stringify(next, null, 2));
    renameSync(target + '.tmp', target);
    this.index = next; this.byId = new Map(next.chunks.map(c => [c.id, c]));
  }
  get pdfPath() { return path.resolve(root, this.index.metadata.relativePdfPath); }
  search(query: string, section?: string, limit = 6) {
    const tokens = terms(query);
    const compact = (s: string) => s.replace(/\s+/g, '');
    const pool = this.index.chunks.filter(c => c.usable && !c.retired && (!section || compact(c.section).includes(compact(section))));
    const frequencies = new Map(tokens.map(token => [token, pool.filter(c => c.text.toLowerCase().includes(token)).length]));
    const scored = pool.map(chunk => {
      const haystack = chunk.text.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (haystack.includes(token)) {
          const frequency = frequencies.get(token)!;
          score += Math.log(1 + pool.length / (frequency + 1)) * Math.min(token.length, 12);
        }
      if (chunk.section.includes(token)) score += Math.min(token.length, 8) * 0.5;
      }
      return { ...chunk, score: score > 0 && chunk.reviewVersionId ? score * 1.35 : score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.min(limit, 10));
  }
  read(id: string, activeOnly = false) {
    const chunk = this.byId.get(id);
    if (!chunk?.usable || activeOnly && chunk.retired) throw new AppError('SOURCE_UNAVAILABLE', '该片段不存在、存在教材疑义、图表尚未复核或已被新版本替代。');
    return chunk;
  }
  validate(citations: Citation[], seen?: Set<string>): Source[] {
    if (!citations.length) throw new AppError('EVIDENCE_MISSING', '教学内容缺少教材依据。');
    return citations.map(ref => {
      const chunk = this.read(ref.sourceId);
      if (seen && !seen.has(chunk.id)) throw new AppError('EVIDENCE_UNSEEN', '引用了本次未检索到的教材片段。');
      const quote = normalizeQuote(ref.quote);
      if (quote.length < 8 || !normalizeQuote(chunk.text).includes(quote))
        throw new AppError('EVIDENCE_MISMATCH', '原文摘录与教材片段不匹配，需要重新查证。');
      const page = this.metadata.pages.find(p => p.pdfPage === chunk.pdfPage);
      return { ...ref, ...(chunk.reviewVersionId ? { reviewVersionId: chunk.reviewVersionId, contentKind: chunk.contentKind } : {}), bbox: chunk.bbox, pageWidth: page?.width, pageHeight: page?.height, pdfPage: chunk.pdfPage, printedPage: chunk.printedPage,
        section: chunk.section, title: this.metadata.title, edition: this.metadata.edition };
    });
  }
  validateTeachingContent(payload: unknown) {
    const value = payload as { kind?: string; goal?: string; acknowledgement?: string; question?: string; notice?: string; blocks?: { text: string }[]; questions?: { prompt: string; answer: string; explanation: string; rubric: string[] }[] };
    const text = [...(value.blocks || []).map(b => b.text), ...(value.questions || []).flatMap(q => [q.prompt, q.answer, q.explanation, ...q.rubric]),
      ...(value.kind === 'inquiry' ? [value.goal, value.acknowledgement, value.question, value.notice] : [])].join('\n');
    const blocked = /(?:真消化率|表观消化率|净利用率|吸收氮|储留氮)[^。\n]{0,100}[=＝÷/×]|食物氮[^。\n]{0,100}粪代谢氮|(?:表观消化率|真消化率)[^。\n]{0,12}(?:高于|低于|大于|小于)[^。\n]{0,12}(?:真消化率|表观消化率)/;
    if (blocked.test(text)) throw new AppError('DISPUTED_CONTENT', '蛋白质评价的相关公式及数值关系存在教材疑义，请改为解释已核实的定义与定性特点，排除公式、数值关系及计算题。');
  }
}
