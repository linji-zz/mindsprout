import type { ActivityCounts, BookSearchHit, Workbench } from '../shared/workbench.ts';
import { EvidenceLibrary } from './evidence.ts';
import { LearningStore } from './store.ts';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { CourseModule } from '../shared/types.ts';
import type { KnowledgeGraph } from '../shared/knowledge-graph.ts';
const topicCache = new WeakMap<EvidenceLibrary, { key: string; modules: CourseModule[] }>();
export function courseModules(library: EvidenceLibrary): CourseModule[] {
  const graphFile = path.join(library.courseDir, 'knowledge-graphs/state.json');
  const key = `${existsSync(graphFile) ? statSync(graphFile).mtimeMs : 0}:${library.index.chunks.length}:${library.revision}`;
  const cached = topicCache.get(library); if (cached?.key === key) return cached.modules;
  const graphs: KnowledgeGraph[] = existsSync(graphFile) ? JSON.parse(readFileSync(graphFile, 'utf8')).graphs : [];
  const modules = library.modules.map(module => ({ ...module, topics: module.sections.map(section => {
    const nodes = graphs.filter(g => g.moduleId === module.id && g.textbookSha256 === library.metadata.sha256).at(-1)?.nodes.filter(n => n.sections.includes(section)) || [];
    const reviewed = library.index.chunks.filter(c => c.moduleId === module.id && c.section === section && c.reviewVersionId && c.usable && !c.retired);
    return { section, names: [...new Set([...(module.topics?.find(t => t.section === section)?.names || []), ...nodes.map(n => n.label), ...reviewed.map(c => c.text.split('\n')[0])])],
      sourceIds: module.topics?.find(t => t.section === section)?.sourceIds || [] };
  }) }));
  topicCache.set(library, { key, modules }); return modules;
}
const empty = (): ActivityCounts => ({ viewed: 0, activities: 0, answered: 0, correct: 0, wrong: 0, unfinished: 0 });
export function workbench(library: EvidenceLibrary, store: LearningStore): Workbench {
  const visits = store.visits();
  const sessions = store.listSessions().map(s => ({ session: s, detail: store.detail(s.id) }));
  return { chapters: courseModules(library).map(module => {
    const counts = (section?: string) => {
      const result = empty();
      result.viewed = visits.filter(v => v.moduleId === module.id && (!section || v.section === section)).length;
      for (const { detail } of sessions.filter(s => s.session.moduleId === module.id && (!section || s.session.section === section || s.session.topic === section))) {
        result.activities += detail.messages.filter(m => m.role === 'assistant' && !m.error && (m.answer && !m.answer.insufficient || m.quizId)).length;
        const questions = detail.quizzes.flatMap(q => q.questions);
        result.answered += questions.filter(q => q.submittedAnswer !== undefined).length;
        result.correct += questions.filter(q => q.feedback?.verdict === 'correct').length;
        result.wrong += questions.filter(q => q.feedback && ['partial', 'incorrect'].includes(q.feedback.verdict)).length;
        result.unfinished += questions.filter(q => q.status !== 'graded').length;
      }
      return result;
    };
    const all = library.index.chunks.filter(c => c.moduleId === module.id && !c.retired);
    return { module, ...counts(), sources: all.length, usableSources: all.filter(c => c.usable).length,
      sections: module.sections.map(name => { const chunks = all.filter(c => c.section === name);
        return { name, ...counts(name), topics: module.topics?.find(t => t.section === name)?.names || [], sources: chunks.length,
          usableSources: chunks.filter(c => c.usable).length, pdfPage: chunks[0]?.pdfPage }; }) };
  }) };
}
export function searchBook(library: EvidenceLibrary, query: string): BookSearchHit[] {
  const needle = query.toLocaleLowerCase().trim(); if (!needle) return [];
  const hits: BookSearchHit[] = [];
  for (const module of courseModules(library)) {
    const chapter = `${module.chapter} ${module.title}`;
    if (chapter.toLocaleLowerCase().includes(needle)) hits.push({ moduleId: module.id, chapter, section: '', topic: '全章', text: module.summary || chapter, pdfPage: module.pdfPages[0] });
    for (const section of module.sections) {
      const topics = module.topics?.find(t => t.section === section)?.names || [];
      if (section.toLocaleLowerCase().includes(needle)) hits.push({ moduleId: module.id, chapter, section, topic: section, text: topics.join('、') || section });
      for (const topic of topics) if (topic !== section && topic.toLocaleLowerCase().includes(needle)) hits.push({ moduleId: module.id, chapter, section, topic, text: `知识点 · ${section}` });
    }
  }
  for (const chunk of library.search(query, undefined, 10)) hits.push({ moduleId: chunk.moduleId, chapter: chunk.chapter,
    section: chunk.section, topic: chunk.section === '章节导入' ? '全章' : chunk.section, text: chunk.text.slice(0, 200), pdfPage: chunk.pdfPage, sourceId: chunk.id });
  return hits.slice(0, 80);
}
