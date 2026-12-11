import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, BookOpen, CalendarDays, ChevronLeft, ChevronRight, CheckSquare, ClipboardCheck, Layers3, LoaderCircle, MessageSquare, MoreHorizontal, Pencil, Play, Search, Trash2, X } from 'lucide-react';
import { modes, modeLabels, type LearningSession, type Mode } from '../shared/types';
import { api } from './api';
import { groupRecords, matchesPractice, sessionModes, type PracticeFilter } from './learning-records-model';
import './learning-records.css';
import './learning-records-dashboard.css';

export type RecordChange = { renamed?: LearningSession; deletedIds?: string[] };
type DeletionPreview = { sessions: LearningSession[]; messages: number; quizzes: number; questions: number; attempts: number; wrong: number; busyIds: string[] };

function RecordDialog({ title, pending, onClose, children }: { title: string; pending: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => { element.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  return createPortal(<dialog ref={dialog} className="record-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}>
    <header><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label="关闭管理弹窗" disabled={pending} onClick={onClose}><X size={19}/></button></header>
    {children}
  </dialog>, document.body);
}

function RenameDialog({ session, onClose, onChanged }: { session: LearningSession; onClose: () => void; onChanged: (change: RecordChange) => Promise<void> }) {
  const [title, setTitle] = useState(session.title), [pending, setPending] = useState(false), [error, setError] = useState('');
  const length = Array.from(title.trim()).length;
  return <RecordDialog title="重命名学习记录" pending={pending} onClose={onClose}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (pending || !length || length > 80) return;
      setPending(true); setError('');
      try {
        const result = await api<{ session: LearningSession }>(`/api/sessions/${session.id}/rename`, { title });
        await onChanged({ renamed: result.session }); onClose();
      } catch (cause) { setError((cause as Error).message); setPending(false); }
    }}>
      <label className="record-title-field">记录名称<input aria-label="学习记录名称" value={title} disabled={pending} autoFocus
        onFocus={event => event.currentTarget.select()} onChange={event => setTitle(event.target.value)} aria-describedby="record-title-help" aria-invalid={length > 80}/></label>
      <p className="record-dialog-note" id="record-title-help">仅修改显示名称，学习内容与排序保持不变。<span>{length} / 80 字</span></p>
      {error && <p className="record-error" role="alert">{error}</p>}
      <footer><button type="button" className="record-secondary" disabled={pending} onClick={onClose}>取消</button><button type="submit" className="primary" disabled={pending || !length || length > 80}>{pending && <LoaderCircle size={15} className="spin"/>}保存名称</button></footer>
    </form>
  </RecordDialog>;
}

function DeleteDialog({ ids, onClose, onChanged }: { ids: string[]; onClose: () => void; onChanged: (change: RecordChange) => Promise<void> }) {
  const [preview, setPreview] = useState<DeletionPreview>(), [pending, setPending] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void api<DeletionPreview>('/api/sessions/deletion-preview', { ids }, { signal: controller.signal })
      .then(setPreview).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [ids]);
  return <RecordDialog title={`删除 ${ids.length} 条学习记录？`} pending={pending} onClose={onClose}>
    {!preview && !error && <p className="record-dialog-note" role="status"><LoaderCircle size={15} className="spin"/>正在核对关联内容……</p>}
    {preview && <>
      <ul className="record-delete-titles">{preview.sessions.map(session => <li key={session.id}>{session.title}</li>)}</ul>
      <div className="record-delete-impact"><p>以下内容将一并删除，且无法恢复：</p><ul>
        <li>{preview.messages} 条对话消息</li><li>{preview.quizzes} 组自测，共 {preview.questions} 道题</li><li>{preview.attempts} 次作答，其中 {preview.wrong} 道待复习错题</li>
      </ul></div>
      <p className="record-dialog-note">作答、正确和错题统计将同步更新。章节浏览足迹与知识图谱会保留。</p>
      {!!preview.busyIds.length && <p className="record-error" role="alert">有 {preview.busyIds.length} 条记录正在生成或评分，请完成后再删除。</p>}
    </>}
    {error && <p className="record-error" role="alert">{error}</p>}
    <footer><button type="button" className="record-secondary" autoFocus disabled={pending} onClick={onClose}>取消</button>
      <button type="button" className="record-danger" disabled={pending || !preview || !!preview.busyIds.length} onClick={async () => {
        if (pending) return;
        setPending(true); setError('');
        try {
          const result = await api<{ deletedIds: string[] }>('/api/sessions/delete', { ids });
          await onChanged(result); onClose();
        } catch (cause) { setError((cause as Error).message); setPending(false); }
      }}>{pending ? <LoaderCircle size={15} className="spin"/> : <Trash2 size={15}/>}确认删除</button></footer>
  </RecordDialog>;
}

function RecordActions({ session, disabled, onRename, onDelete }: { session: LearningSession; disabled: boolean; onRename: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), id = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const action = (callback: () => void) => { trigger.current?.focus(); setOpen(false); callback(); };
  return <div ref={ref} className="record-more" onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    <button ref={trigger} type="button" className="record-more-trigger" aria-label={`记录操作：${session.title}`} aria-expanded={open} aria-controls={id} disabled={disabled} onClick={() => setOpen(!open)}><MoreHorizontal size={19} aria-hidden="true" /></button>
    {open && <div id={id} className="record-more-options" role="group" aria-label={`${session.title}的管理操作`} onBlur={event => { if (!ref.current?.contains(event.relatedTarget)) setOpen(false); }}>
      <button type="button" aria-label={`重命名记录：${session.title}`} disabled={disabled} onClick={() => action(onRename)}><Pencil size={14} aria-hidden="true" />重命名</button>
      <button type="button" className="delete" aria-label={`删除记录：${session.title}`} disabled={disabled} onClick={() => action(onDelete)}><Trash2 size={14} aria-hidden="true" />删除记录</button>
    </div>}
  </div>;
}

function PracticeState({ session }: { session: LearningSession }) {
  const practice = session.overview?.practice;
  if (!practice) return <span className="record-practice-note">{session.unfinished ? `${session.unfinished} 题待处理` : '打开查看学习内容'}</span>;
  if (!practice.total && session.inquiry) return <span className="record-practice-note"><MessageSquare size={13} aria-hidden="true" />{session.inquiry.completedCount > 0 ? `已完成 ${session.inquiry.completedCount} 次探究` : '启思探究进行中'}{session.inquiry.stage !== 'completed' ? ' · 等待你的回答' : ' · 可继续相关主题'}</span>;
  if (!practice.total) return <span className="record-practice-note"><MessageSquare size={13} aria-hidden="true" />{session.overview!.messageCount} 条对话 · 暂无练习</span>;
  return <span className="record-practice">
    <span className="record-practice-heading"><span><ClipboardCheck size={13} aria-hidden="true" />已作答 <b>{practice.answered}</b> / {practice.total} 题</span><span>{practice.unanswered ? `${practice.unanswered} 题未作答` : practice.graded === practice.total ? '评分已完成' : '查看评分状态'}</span></span>
    <span className="record-progress" role="progressbar" aria-label="练习作答进度" aria-valuenow={practice.answered} aria-valuemax={practice.total} aria-valuemin={0}><span style={{ width: `${practice.answered / practice.total * 100}%` }} /></span>
    {(practice.failed > 0 || practice.grading + practice.pending > 0 || practice.uncertain > 0) && <span className="record-practice-flags">{practice.failed > 0 && <span>{practice.failed} 题评分失败，可重试</span>}{practice.grading + practice.pending > 0 && <span>{practice.grading + practice.pending} 题评分中</span>}{practice.uncertain > 0 && <span>{practice.uncertain} 题评分待确认</span>}</span>}
  </span>;
}

export function LearningRecords({ sessions, chapters, disabled, chapterLabel, onOpen, onStart, onChanged }: {
  sessions: LearningSession[]; chapters: { id: string; label: string }[]; disabled: boolean;
  chapterLabel: (id: string) => string; onOpen: (id: string) => void; onStart: () => void; onChanged: (change: RecordChange) => Promise<void>;
}) {
  const [query, setQuery] = useState(''), [moduleId, setModule] = useState(''), [mode, setMode] = useState<Mode | ''>(''), [status, setStatus] = useState<PracticeFilter>('all');
  const [page, setPage] = useState(1), [managing, setManaging] = useState(false), [selected, setSelected] = useState<string[]>([]);
  const [result, setResult] = useState<{ query: string; ids: string[] }>(), [searchError, setSearchError] = useState('');
  const [revision, setRevision] = useState(0), [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState<LearningSession>(), [deleting, setDeleting] = useState<string[]>();
  const listHeading = useRef<HTMLHeadingElement>(null), search = query.trim(), filterKey = `${moduleId}:${mode}:${status}`;
  useEffect(() => { setSelected([]); setNotice(''); setPage(1); }, [query, filterKey]);
  useEffect(() => {
    setSearchError(''); setResult(undefined);
    if (!search) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<{ ids: string[] }>(`/api/sessions/search?q=${encodeURIComponent(search)}`, undefined, { signal: controller.signal })
        .then(value => { if (!controller.signal.aborted) setResult({ query: search, ids: value.ids }); })
        .catch(cause => { if (!controller.signal.aborted) { setSearchError(cause.message); setResult({ query: search, ids: [] }); } });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [search, revision]);
  const searching = !!search && result?.query !== search, matches = new Set(result?.ids);
  const visible = sessions.filter(session => (!moduleId || session.moduleId === moduleId) && (!mode || sessionModes(session).includes(mode)) && matchesPractice(session, status) && (!search || matches.has(session.id)));
  const selectedIds = selected.filter(id => visible.some(session => session.id === id));
  const allSelected = visible.length > 0 && selectedIds.length === visible.length;
  const pageCount = Math.max(1, Math.ceil(visible.length / 12)), currentPage = Math.min(page, pageCount), pageRecords = visible.slice((currentPage - 1) * 12, currentPage * 12);
  const continuing = visible.filter(session => (session.unfinished || 0) > 0).sort((a, b) => Number((b.overview?.practice.unanswered || 0) > 0) - Number((a.overview?.practice.unanswered || 0) > 0));
  const usedModes = new Set(visible.flatMap(sessionModes));
  const reset = () => { setModule(''); setMode(''); setStatus('all'); setQuery(''); setPage(1); };
  const movePage = (next: number) => { setPage(next); setSelected([]); requestAnimationFrame(() => { listHeading.current?.focus({ preventScroll: true }); listHeading.current?.scrollIntoView({ behavior: 'auto', block: 'start' }); }); };
  async function changed(change: RecordChange) {
    await onChanged(change); setSelected([]); setRevision(value => value + 1);
    setNotice(change.renamed ? '记录名称已更新' : `已删除 ${change.deletedIds?.length || 0} 条学习记录`);
  }
  return <div className={`learning-records records-dashboard ${searching ? 'is-searching' : ''}`}>
    <div className="lr-scope"><span><Layers3 size={16} aria-hidden="true" />学习积累总览<small>随下方筛选与搜索同步更新</small></span><button type="button" className="record-secondary" disabled={disabled} onClick={onStart}>开始新的学习<ArrowUpRight size={14} aria-hidden="true" /></button></div>
    <div className="lr-metrics" aria-busy={searching}>
      {[{ label: '学习记录', value: visible.length, unit: '条', icon: <BookOpen size={18} />, note: `全部记录 ${sessions.length} 条` }, { label: '涉及教材章节', value: new Set(visible.map(session => session.moduleId)).size, unit: '章', icon: <Layers3 size={18} />, note: '按记录所属章节统计' }, { label: '使用过的学习方式', value: usedModes.size, unit: '种', icon: <MessageSquare size={18} />, note: '同一记录可包含多种方式' }, { label: '待继续练习', value: continuing.length, unit: '条', icon: <Play size={18} />, note: '有未答题或待处理的评分' }].map(item => <article className="lr-metric" key={item.label}><div><span>{item.label}</span><i aria-hidden="true">{item.icon}</i></div><strong>{searching ? '—' : item.value}<small>{item.unit}</small></strong><p>{item.note}</p></article>)}
    </div>
    <div className="lr-filter-panel"><div className="record-toolbar"><label className="record-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="搜索学习记录" placeholder="搜索记录标题或对话内容" maxLength={160} value={query} disabled={disabled} onChange={event => setQuery(event.target.value)} /></label><button type="button" className={`record-secondary record-manage ${managing ? 'active' : ''}`} disabled={disabled} aria-pressed={managing} onClick={() => { setManaging(!managing); setSelected([]); }}><CheckSquare size={16} aria-hidden="true" />{managing ? '完成管理' : '管理记录'}</button></div>
      <div className="lr-filters"><label>教材章节<select aria-label="学习记录章节筛选" value={moduleId} disabled={disabled} onChange={event => setModule(event.target.value)}><option value="">全部章节</option>{chapters.map(chapter => <option value={chapter.id} key={chapter.id}>{chapter.label}</option>)}</select></label>
        <label>教学方式<select aria-label="学习记录教学方式" value={mode} disabled={disabled} onChange={event => setMode(event.target.value as Mode | '')}><option value="">全部方式</option>{modes.map(item => <option value={item} key={item}>{modeLabels[item]}</option>)}</select></label>
        <label>练习状态<select aria-label="学习记录练习状态" value={status} disabled={disabled} onChange={event => setStatus(event.target.value as PracticeFilter)}><option value="all">全部学习记录</option><option value="unfinished">待继续练习</option><option value="unanswered">有未答题</option><option value="completed">评分已完成</option><option value="uncertain">评分待确认</option><option value="none">暂无练习</option></select></label>
        {(moduleId || mode || status !== 'all' || query) && <button type="button" className="lr-reset" disabled={disabled} onClick={reset}>重置筛选<X size={12} aria-hidden="true" /></button>}</div>
      <div className="lr-mode-summary"><span>本次使用方式</span>{modes.map(item => { const n = visible.filter(session => sessionModes(session).includes(item)).length; return <button type="button" key={item} disabled={disabled || searching} aria-pressed={mode === item} onClick={() => setMode(mode === item ? '' : item)}>{modeLabels[item]}<b>{searching ? '—' : n}</b></button>; })}</div>
    </div>
    {managing && <div className="record-selection-bar"><label><input type="checkbox" aria-label="全选当前筛选结果" checked={allSelected} ref={element => { if (element) element.indeterminate = selectedIds.length > 0 && !allSelected; }} disabled={disabled || searching || !visible.length} onChange={() => setSelected(allSelected ? [] : visible.map(session => session.id))} />全选筛选结果（{searching ? '…' : visible.length} 条，含其他页）</label><span>已选 {selectedIds.length} 条</span><button type="button" className="record-danger" disabled={disabled || searching || !selectedIds.length} onClick={() => setDeleting(selectedIds)}><Trash2 size={15} aria-hidden="true" />删除所选</button></div>}
    <div className="record-result-summary" role="status" aria-live="polite">{searching ? '正在搜索记录……' : notice || `共 ${visible.length} 条记录${search ? ` · 匹配「${search}」` : ''}${visible.length ? ` · 第 ${currentPage} / ${pageCount} 页` : ''}`}</div>
    {searchError && <p className="record-error" role="alert">{searchError}</p>}
    {!searching && !searchError && continuing.length > 0 && !managing && <section className="lr-continue" aria-label="继续学习"><header><div><span className="lr-kicker">PICK UP WHERE YOU LEFT OFF</span><h2>把上次的练习，接着完成。</h2></div><span>{continuing.length} 条待继续</span></header><div className="lr-continue-grid">{continuing.slice(0, 3).map(session => <button type="button" disabled={disabled} className="lr-resume" key={session.id} onClick={() => onOpen(session.id)} aria-label={`继续练习：${session.title}`}><span className="lr-resume-top"><i><Play size={13} aria-hidden="true" /></i><span>{chapterLabel(session.moduleId)}</span><ArrowUpRight size={15} aria-hidden="true" /></span><strong>{session.title}</strong><PracticeState session={session} /><span className="lr-resume-action">{session.overview?.practice.failed ? '继续练习 · 需重试评分' : session.overview?.practice.unanswered ? '继续练习' : '查看评分进度'}<ChevronRight size={13} aria-hidden="true" /></span></button>)}</div>{continuing.length > 3 && status !== 'unfinished' && <button type="button" className="lr-show-pending" disabled={disabled} onClick={() => setStatus('unfinished')}>筛选全部待继续记录<ChevronRight size={13} aria-hidden="true" /></button>}</section>}
    {!searching && !!visible.length && <section className="lr-history" aria-label="按最近更新日期分组的学习记录"><header className="lr-history-heading"><div><span className="lr-kicker">YOUR LEARNING ARCHIVE</span><h2 ref={listHeading} tabIndex={-1}>每一次理解，都值得回看。</h2></div><span><CalendarDays size={13} aria-hidden="true" />最近更新在前 · 每页 12 条</span></header>
      {groupRecords(pageRecords).map(group => <section className="lr-date-group" key={group.date}><h3><i /><time dateTime={group.date}>{group.label}</time><span>{group.records.length} 条记录</span></h3><div className="record-list">{group.records.map(session => <article className={`record-card ${selectedIds.includes(session.id) ? 'selected' : ''}`} key={session.id}>
        {managing && <label className="record-checkbox"><input type="checkbox" aria-label={`选择记录：${session.title}`} disabled={disabled} checked={selectedIds.includes(session.id)} onChange={event => setSelected(event.target.checked ? [...selectedIds, session.id] : selectedIds.filter(id => id !== session.id))} /></label>}
        <button type="button" className="record-open" disabled={disabled} onClick={() => onOpen(session.id)} aria-label={`打开学习记录：${session.title}`}><span className="lr-card-top"><span className="lr-card-modes">{sessionModes(session).length === 0 && <span className="lr-mode-tag">尚未开始</span>}{sessionModes(session).map(item => <span key={item} className={`lr-mode-tag mode-${item}`}>{modeLabels[item]}</span>)}</span></span><span className="record-copy"><strong>{session.title}</strong><span className="record-chapter">{chapterLabel(session.moduleId)}{session.section && ` · ${session.section}`}{session.step > 0 && ` · 第 ${session.step} 步`}</span></span><span className={`lr-preview ${session.overview?.preview ? '' : 'is-empty'}`}>{session.overview?.preview || '这份记录还没有可展示的对话内容，打开后继续学习。'}</span><PracticeState session={session} /><span className="lr-card-footer"><time dateTime={session.updatedAt} title={new Date(session.updatedAt).toLocaleString('zh-CN')}>{new Date(session.updatedAt).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })} 更新<span> · {session.overview?.messageCount || 0} 条对话</span></time><span className="lr-open-label">{session.overview?.practice.unanswered ? '继续练习' : '回看记录'}<ArrowUpRight size={13} aria-hidden="true" /></span></span></button>
        <RecordActions session={session} disabled={disabled} onRename={() => setRenaming(session)} onDelete={() => setDeleting([session.id])} />
      </article>)}</div></section>)}
      <nav className="lr-pagination" aria-label="学习记录分页"><span>第 {currentPage} / {pageCount} 页 · 共 {visible.length} 条</span><div><button type="button" className="record-secondary" disabled={disabled || currentPage === 1} onClick={() => movePage(currentPage - 1)}><ChevronLeft size={15} aria-hidden="true" />上一页</button><button type="button" className="record-secondary" disabled={disabled || currentPage === pageCount} onClick={() => movePage(currentPage + 1)}>下一页<ChevronRight size={15} aria-hidden="true" /></button></div></nav>
    </section>}
    {!searching && !searchError && !visible.length && <div className="empty-state"><BookOpen size={35} aria-hidden="true" /><h3>{sessions.length ? '没有符合条件的学习记录' : '你的学习记录从这里开始'}</h3><p>{sessions.length ? '调整关键词、章节、教学方式或练习状态，重新发现你的学习积累。' : '选择一个知识点，开始第一次提问。'}</p>{sessions.length > 0 && <button type="button" className="record-secondary" onClick={reset}>重置筛选</button>}{!sessions.length && <button type="button" className="primary" disabled={disabled} onClick={onStart}>开始学习<ChevronRight size={15} aria-hidden="true" /></button>}</div>}
    {renaming && <RenameDialog session={renaming} onClose={() => setRenaming(undefined)} onChanged={changed} />}
    {deleting && <DeleteDialog ids={deleting} onClose={() => setDeleting(undefined)} onChanged={changed} />}
  </div>;
}

