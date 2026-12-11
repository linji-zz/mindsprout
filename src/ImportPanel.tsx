import { useState } from 'react';
import { ArrowRight, BookOpen, CheckCircle2, LoaderCircle, RotateCcw } from 'lucide-react';
import type { CourseCatalog, ImportJob } from '../shared/types';
import { api } from './api';

const labels: Record<ImportJob['status'], string> = { queued: '等待导入', extracting: '提取原文', reviewing: 'Agent 整理中', validating: '校验中', completed: '已导入', failed: '导入失败' };
export function ImportPanel({ catalog, refresh, onLearn }: { catalog?: CourseCatalog; refresh: () => Promise<void>; onLearn: (id: string) => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  if (!catalog) return <p role="status">正在读取教材目录……</p>;
  const imported = catalog.chapters.filter(c => c.imported).length;
  const latest = new Map(catalog.jobs.map(j => [j.moduleId, j]));
  const active = (id: string) => { const job = latest.get(id); return job && !['completed', 'failed'].includes(job.status); };
  const available = catalog.chapters.filter(c => !c.imported && !active(c.id));
  const pending = selected.filter(id => available.some(c => c.id === id));
  async function start(ids: string[]) {
    setSubmitting(true); setError('');
    try { await api('/api/imports', { moduleIds: ids }); setSelected([]); await refresh(); }
    catch (e) { setError((e as Error).message); }
    finally { setSubmitting(false); }
  }
  return <section className="import-panel">
    <span className="eyebrow">YOUR TEXTBOOK LIBRARY</span><h1>把教材，变成可学习的章节。</h1>
    <p className="view-intro">选择《临床营养学》中的章节。导入完成后，可切换章节进行答疑、讲解和自测。</p>
    <div className="import-overview" aria-live="polite"><BookOpen size={23}/><div><strong>已导入 {imported} / {catalog.chapters.length} 章</strong><p>逐页核对来源 · 保留教材原文 · 疑义片段单独标记</p></div></div>
    <div className="import-toolbar"><label><input type="checkbox" aria-label="选择全部待导入章节" disabled={!available.length || submitting} checked={!!available.length && pending.length === available.length} onChange={e => setSelected(e.target.checked ? available.map(c => c.id) : [])}/>选择全部待导入章节</label>
      <button className="primary" disabled={!pending.length || submitting} onClick={() => void start(pending)}>{submitting ? <LoaderCircle className="spin" size={16}/> : <BookOpen size={16}/>}导入所选章节{pending.length ? `（${pending.length}）` : ''}</button></div>
    {error && <p className="import-error" role="alert">{error}</p>}
    <p className="import-help">任务按章处理，离开此页面仍会继续。完成校验的章节自动开放学习，未完成的章节可在此重试。</p>
    <div className="chapter-list">{catalog.chapters.map(chapter => {
      const job = latest.get(chapter.id), working = active(chapter.id);
      return <article key={chapter.id} className={`import-chapter ${chapter.imported ? 'imported' : ''}`}>
        <div className="chapter-selection">{chapter.imported ? <CheckCircle2 size={19}/> : <input type="checkbox" aria-label={`选择${chapter.chapter} ${chapter.title}`} checked={pending.includes(chapter.id)} disabled={!!working || submitting} onChange={e => setSelected(e.target.checked ? [...selected, chapter.id] : selected.filter(id => id !== chapter.id))}/>}</div>
        <div className="chapter-description"><h2>{chapter.chapter} <span>{chapter.title}</span></h2><p>{chapter.sections.length} 节 · 书内 {chapter.printedPages[0]}–{chapter.printedPages[1]} 页{chapter.imported ? ` · ${chapter.usableChunks} 个可用片段` : ''}</p>
          {job && <p className={`import-status status-${job.status}`} role={working ? 'status' : undefined}>{working && <LoaderCircle size={12} className="spin"/>}{chapter.imported ? '章节已导入，可开始学习' : `${labels[job.status]} · ${job.message}`}</p>}
        </div>
        {chapter.imported ? <button className="text-button" onClick={() => onLearn(chapter.id)}>开始学习 <ArrowRight size={14}/></button> : job?.status === 'failed' ? <button className="text-button" disabled={submitting} onClick={() => void start([chapter.id])}><RotateCcw size={14}/>重试导入</button> : <span className="chapter-state">{working ? labels[job!.status] : '待导入'}</span>}
      </article>;
    })}</div>
  </section>;
}
