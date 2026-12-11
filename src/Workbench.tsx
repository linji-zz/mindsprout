import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Network, Search } from 'lucide-react';
import type { LearningSession } from '../shared/types';
import type { BookSearchHit, Workbench as BookData } from '../shared/workbench';
import { api } from './api';
import { NutritionArt } from './NutritionArt';
import { ChapterArt } from './ChapterArt';
import { useTheme } from './Theme';

export function Workbench({ data, sessions, onSelect, onResume, onGraph, onRead, disabled, query, onQueryChange }: {
  data?: BookData; sessions: LearningSession[]; disabled: boolean;
  query: string; onQueryChange: (query: string) => void;
  onSelect: (moduleId: string, section: string, topic: string, page?: number) => void;
  onResume: (id: string) => void; onGraph: (id: string) => void;
  onRead: () => void;
}) {
  const { theme } = useTheme();
  const [hits, setHits] = useState<BookSearchHit[]>([]), [searching, setSearching] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (!query.trim()) { setHits([]); setSearching(false); setError(''); return; }
    setSearching(true);
    const timer = window.setTimeout(() => {
      void api<BookSearchHit[]>(`/api/workbench/search?q=${encodeURIComponent(query.trim())}`).then(result => { if (active) { setHits(result); setError(''); } })
        .catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setSearching(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [query]);
  const chapters = data?.chapters || [];
  const sectionCount = chapters.reduce((n, c) => n + c.sections.length, 0);
  return <section className="book-workbench">
    <header className="book-heading"><div className="book-heading-copy"><span className="eyebrow">以知为种 · 在理解中生长</span><h1>一卷营养，<br/>慢慢读懂。</h1><span className="heading-rule"/><p>从食物与营养素，到每一份临床关怀。<br/>沿着教材的脉络，让知识在理解中生长。</p><span className="book-edition"><BookOpen size={14}/>《临床营养学》<i/>人民卫生出版社</span><button className="primary book-read-entry" disabled={disabled || !data} onClick={onRead}><BookOpen size={18}/>教材阅读<ArrowRight size={16}/></button></div>{theme === 'default' ? <NutritionArt/> : <ChapterArt moduleId="chapter-01"/>}<span className="book-heading-watermark" aria-hidden="true">知芽</span></header>
    <div className="book-stats"><span><b>{chapters.length}</b> 章</span><span><b>{sectionCount}</b> 节</span><span><b>{chapters.filter(c => c.activities > 0).length}</b> 章已有学习活动</span><span><b>{chapters.reduce((n, c) => n + c.answered, 0)}</b> 题已作答</span></div>
    <label className="book-search"><Search size={19}/><input aria-label="全书搜索" maxLength={160} placeholder="搜索章节、小节、知识点或教材原文" value={query} onChange={e => onQueryChange(e.target.value)}/>{query ? <button onClick={() => onQueryChange('')}>清除</button> : <span className="search-hint">从一个好问题开始</span>}</label>
    {error && <p role="alert">{error}</p>}
    {query.trim() ? <div className="book-search-results" aria-live="polite"><p>{searching ? '正在检索全书……' : `找到 ${hits.length} 个结果`}</p>{hits.map((hit, i) => <button disabled={disabled} key={`${hit.moduleId}:${hit.topic}:${i}`} onClick={() => onSelect(hit.moduleId, hit.section === '章节导入' ? '' : hit.section, hit.topic, hit.pdfPage)}><small>{hit.chapter} · {hit.section || '全章'}{hit.pdfPage ? ` · 书内 ${hit.pdfPage - 20} 页` : ''}</small><strong>{hit.topic}</strong><p>{hit.text}</p><ArrowRight size={16}/></button>)}</div> : <>
      {!!sessions.length && <section className="book-resume"><div><small>继续上次的学习</small><strong>{sessions[0].title}</strong><span>{chapters.find(c => c.module.id === sessions[0].moduleId)?.module.chapter} · {sessions[0].topic}</span></div><button className="primary" disabled={disabled} onClick={() => onResume(sessions[0].id)}>继续学习 <ArrowRight size={15}/></button></section>}
      <div className="section-title"><div><span className="tiny-line"/><h2>全书目录</h2></div><span>展开章节，选择小节或知识点</span></div>
      <div className="book-chapters">{chapters.map((chapter, index) => <article className="book-chapter" key={chapter.module.id} data-chapter={chapter.module.id}>
        <div className="book-chapter-opening"><div className="book-chapter-title"><span>{chapter.module.chapter}</span><span className="chapter-ordinal" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><h2>{chapter.module.title}</h2></div><ChapterArt moduleId={chapter.module.id} className="chapter-card-art"/></div><p className="book-chapter-summary">{chapter.module.summary || `包含${chapter.sections.map(s => s.name).join('、')}`}</p>
        <div className="chapter-activity"><span>{chapter.viewed ? `浏览 ${chapter.viewed} 个范围` : '尚未浏览'}</span><span>学习活动 {chapter.activities}</span><span>已答 {chapter.answered} · 正确 {chapter.correct}</span>{chapter.unfinished > 0 && <span>未完成 {chapter.unfinished} 题</span>}</div>
        <p className="book-availability">{chapter.sections.length} 节 · {chapter.usableSources} / {chapter.sources} 段当前可用 · 未核实内容可查原页</p>
        <div className="chapter-actions"><button disabled={disabled} onClick={() => onSelect(chapter.module.id, '', '全章')}><BookOpen size={15}/>学习本章</button><button disabled={disabled} onClick={() => onGraph(chapter.module.id)}><Network size={15}/>知识图谱</button></div>
        <details><summary>展开 {chapter.sections.length} 个小节</summary><div className="book-section-list">{chapter.sections.map((section, i) => <section key={section.name}><button className="book-section-link" disabled={disabled} onClick={() => onSelect(chapter.module.id, section.name, section.name, section.pdfPage)}><span>{String(i + 1).padStart(2, '0')}</span><strong>{section.name}</strong><ArrowRight size={13}/></button><small>{section.viewed ? '已浏览' : '未浏览'} · 学习 {section.activities} 次 · 作答 {section.answered} 题{section.unfinished ? ` · 未完成 ${section.unfinished} 题` : ''}</small><div className="book-topic-links">{section.topics.map(topic => <button disabled={disabled} key={topic} onClick={() => onSelect(chapter.module.id, section.name, topic, section.pdfPage)}>{topic}</button>)}</div></section>)}</div></details>
      </article>)}</div><p className="book-progress-note">浏览、学习活动和作答分别记录。一次答对不等同于长期掌握。</p>
    </>}
  </section>;
}
