import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, BookOpen, Bookmark, FileText, Highlighter, Layers3, Search, Tag, X } from 'lucide-react';
import type { StudyResource, StudyTopic } from '../shared/study';
import CourseMarkdown from './Markdown';
import { editResource } from './StudyResources';
import { canReadSource, filterNotebook, resourceExcerpt, resourceKinds, resourceLabels, sourceLabels, sourceState, type NotebookSort, type SourceFilter } from './study-notebook-model';
import './study-notebook.css';

const icons = { note: FileText, bookmark: Bookmark, annotation: Highlighter };
const stateLabels = { available: '来源可查阅', changed: '来源已变化', deleted: '来源已删除', independent: '独立资料' };
function sourceText(resource: StudyResource) {
  const info = resource.sourceInfo;
  return [...new Set([info?.chapter, info?.section, info?.topic, info?.printedPage && `书内 ${info.printedPage} 页`].filter(Boolean))].join(' · ') || (resource.target.kind === 'none' ? '未关联教材或学习记录' : sourceLabels[resource.target.kind]);
}
const dateText = (value: string) => new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

function ResourceDetail({ resource, busy, onClose, onRead, onDelete }: { resource: StudyResource; busy: boolean; onClose: () => void; onRead: () => void; onDelete: () => Promise<boolean> }) {
  const dialog = useRef<HTMLDialogElement>(null), headingId = useId();
  const [error, setError] = useState('');
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => { dialog.current?.close(); if (previous?.isConnected) previous.focus(); else document.querySelector<HTMLInputElement>('.notebook-search input')?.focus(); };
  }, []);
  const state = sourceState(resource), Icon = icons[resource.kind];
  return createPortal(<dialog ref={dialog} className="notebook-detail" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><span className={`notebook-type type-${resource.kind}`}><Icon size={15}/>{resourceLabels[resource.kind]}</span><button type="button" aria-label="关闭资料详情" onClick={onClose}><X size={20}/></button></header>
    <h2 id={headingId}>{resource.title}</h2>
    <p className="notebook-detail-date">更新于 {dateText(resource.updatedAt)} · 创建于 {dateText(resource.createdAt)}</p>
    <div className={`notebook-source-box source-${state}`}><span>{stateLabels[state]}</span><p>{sourceText(resource)}</p>{resource.sourceInfo?.sessionTitle && <p>所属学习记录：{resource.sourceInfo.sessionTitle}</p>}
      {state === 'changed' && <p>来源版本已变化，请检查或重新关联。{resource.target.versionId ? '可查看保存的来源版本。' : ''}</p>}
      {state === 'deleted' && <p>原学习记录已删除，保存的正文和备注仍可阅读、编辑。</p>}
    </div>
    {!!resource.tags.length && <div className="notebook-tags">{resource.tags.map(tag => <span key={tag}>#{tag}</span>)}</div>}
    <div className="notebook-detail-body"><CourseMarkdown>{resource.body || '暂无正文，可编辑补充自己的理解。'}</CourseMarkdown></div>
    <footer><div className="notebook-detail-actions"><button className="notebook-primary" onClick={() => editResource({ resource, kind: resource.kind, title: resource.title, target: resource.target })}>编辑资料</button>{resource.target.kind !== 'none' && <button disabled={!canReadSource(resource)} onClick={onRead}>回到来源 <ArrowUpRight size={15}/></button>}</div>
      <details className="notebook-more" onKeyDown={event => { if (event.key === 'Escape' && event.currentTarget.open) { event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false; } }}><summary>更多操作</summary><button disabled={busy} onClick={async () => { if (!confirm('删除这份个人资料？不会影响成绩和任务。')) return; setError(''); if (await onDelete()) onClose(); else setError('删除未完成，请稍后重试。'); }}>删除资料</button></details>
    </footer>{error && <p role="alert">{error}</p>}
  </dialog>, document.body);
}

export function StudyNotebook({ resources, topics, busy, onReadResource, onDelete }: { resources: StudyResource[]; topics: StudyTopic[]; busy: boolean; onReadResource: (resource: StudyResource) => void; onDelete: (id: string) => Promise<boolean> }) {
  const [query, setQuery] = useState(''), [moduleId, setModule] = useState(''), [tag, setTag] = useState('');
  const [source, setSource] = useState<SourceFilter>('all'), [sort, setSort] = useState<NotebookSort>('updated');
  const [kind, setKind] = useState<'all' | StudyResource['kind']>('all'), [page, setPage] = useState(1), [selectedId, setSelectedId] = useState('');
  const resultsRef = useRef<HTMLDivElement>(null);
  const chapterOrder = new Map([...new Set(topics.map(topic => topic.moduleId))].map((id, index) => [id, index]));
  const chapters = [...new Map(resources.filter(r => r.sourceInfo?.moduleId).map(r => [r.sourceInfo!.moduleId!, r.sourceInfo!.chapter || r.sourceInfo!.moduleId!])).entries()].sort((a, b) => (chapterOrder.get(a[0]) ?? Infinity) - (chapterOrder.get(b[0]) ?? Infinity) || a[1].localeCompare(b[1], 'zh-CN'));
  const tags = [...new Set(resources.flatMap(resource => resource.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const filtered = filterNotebook(resources, { query, moduleId, tag, source, sort });
  const visible = filtered.filter(resource => kind === 'all' || resource.kind === kind);
  const pages = Math.max(1, Math.ceil(visible.length / 12)), currentPage = Math.min(page, pages);
  const selected = resources.find(resource => resource.id === selectedId);
  const active = Boolean(query || moduleId || tag || source !== 'all' || kind !== 'all');
  function change<T>(setter: (value: T) => void, value: T) { setter(value); setPage(1); }
  function reset() { setQuery(''); setModule(''); setTag(''); setSource('all'); setKind('all'); setPage(1); }
  function turn(next: number) { setPage(next); resultsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  const metrics = [
    { label: '资料积累', value: visible.length, unit: '份', icon: Layers3, note: '保存的理解、发现与参考' },
    { label: '涉及章节', value: new Set(visible.map(r => r.sourceInfo?.moduleId).filter(Boolean)).size, unit: '章', icon: BookOpen, note: '按资料的实际来源统计' },
    { label: '整理标签', value: new Set(visible.flatMap(r => r.tags)).size, unit: '个', icon: Tag, note: '串联不同类型的学习资料' },
    { label: '来源待检查', value: visible.filter(r => ['changed', 'deleted'].includes(sourceState(r))).length, unit: '份', icon: ArrowUpRight, note: '来源变化或原记录已删除' },
  ];
  return <div className="study-notebook">
    <div className="notebook-overview" aria-label="资料概览">{metrics.map(({ label, value, unit, icon: Icon, note }) => <article key={label}><div><span>{label}</span><Icon size={18}/></div><strong>{value}<small>{unit}</small></strong><p>{note}</p></article>)}</div>
    <section className="notebook-library" aria-label="我的资料库">
      <div className="notebook-section-heading"><div><span className="notebook-eyebrow">PERSONAL COLLECTION</span><h2>把零散的收获，整理成自己的知识。</h2></div><p>{active ? '当前筛选范围' : '全部个人资料'} · 共 {visible.length} 份</p></div>
      <nav className="notebook-types" aria-label="资料类型"><button aria-pressed={kind === 'all'} onClick={() => change(setKind, 'all')}>全部资料 <span>{filtered.length}</span></button>{resourceKinds.map(value => { const Icon = icons[value]; return <button key={value} aria-pressed={kind === value} onClick={() => change(setKind, value)}><Icon size={16}/>{resourceLabels[value]} <span>{filtered.filter(r => r.kind === value).length}</span></button>; })}</nav>
      <div className="notebook-filters"><label className="notebook-search"><span>全文搜索</span><div><Search size={17}/><input value={query} placeholder="搜索标题、正文、标签或来源" onChange={event => change(setQuery, event.target.value)}/></div></label><label>章节<select aria-label="资料章节筛选" value={moduleId} onChange={event => change(setModule, event.target.value)}><option value="">全部章节</option>{chapters.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label><label>标签<select aria-label="资料标签筛选" value={tag} onChange={event => change(setTag, event.target.value)}><option value="">全部标签</option>{tags.map(value => <option key={value} value={value}>{value}</option>)}</select></label><label>来源状态<select aria-label="资料来源状态筛选" value={source} onChange={event => change(setSource, event.target.value as SourceFilter)}><option value="all">全部来源</option>{Object.entries(stateLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></div>
      <div className="notebook-results-bar" ref={resultsRef}><p role="status">找到 <strong>{visible.length}</strong> 份资料{visible.length > 0 && ` · 显示 ${(currentPage - 1) * 12 + 1}–${Math.min(currentPage * 12, visible.length)} 份`}</p><div>{active && <button onClick={reset}>清除筛选</button>}<label>排序<select aria-label="资料排序" value={sort} onChange={event => change(setSort, event.target.value as NotebookSort)}><option value="updated">最近更新</option><option value="created">最近创建</option><option value="title">标题排序</option></select></label></div></div>
      <div className="notebook-card-grid">{visible.slice((currentPage - 1) * 12, currentPage * 12).map(resource => { const Icon = icons[resource.kind], state = sourceState(resource); return <article className={`notebook-card card-${resource.kind}`} key={resource.id}><button className="notebook-card-open" aria-label={`查看资料：${resource.title}`} onClick={() => setSelectedId(resource.id)}><div className="notebook-card-top"><span className={`notebook-type type-${resource.kind}`}><Icon size={14}/>{resourceLabels[resource.kind]}</span><ArrowUpRight size={17}/></div><h3>{resource.title}</h3><p className="notebook-excerpt">{resourceExcerpt(resource.body) || '还没有正文，打开资料补充自己的理解。'}</p><div className={`notebook-card-source source-${state}`}><span>{state === 'available' ? sourceLabels[resource.target.kind] : stateLabels[state]}</span><p>{sourceText(resource)}</p></div><div className="notebook-tags">{resource.tags.slice(0, 3).map(value => <span key={value}>#{value}</span>)}{resource.tags.length > 3 && <span>+{resource.tags.length - 3}</span>}</div><div className="notebook-card-bottom"><time dateTime={resource.updatedAt}>更新于 {dateText(resource.updatedAt)}</time><span>阅读详情 →</span></div></button></article>; })}</div>
      {!visible.length && <div className="notebook-empty"><BookOpen size={32}/><h3>{resources.length ? '没有符合条件的资料' : '从一份笔记开始，留下自己的理解。'}</h3><p>{resources.length ? '试试其他关键词，或调整章节、标签和来源筛选。' : '新建笔记，或在教材、学习回复和练习题旁保存资料。'}</p>{active && <button onClick={reset}>查看全部资料</button>}</div>}
      {visible.length > 0 && <nav className="notebook-pagination" aria-label="资料分页"><span>每页 12 份 · 第 {currentPage} / {pages} 页</span><div><button disabled={currentPage === 1} onClick={() => turn(currentPage - 1)}>上一页</button><button disabled={currentPage === pages} onClick={() => turn(currentPage + 1)}>下一页</button></div></nav>}
    </section>
    {selected && <ResourceDetail key={selected.id} resource={selected} busy={busy} onClose={() => setSelectedId('')} onRead={() => { setSelectedId(''); onReadResource(selected); }} onDelete={() => onDelete(selected.id)}/>}
  </div>;
}
