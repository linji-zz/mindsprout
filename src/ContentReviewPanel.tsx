import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, CheckCircle2, LoaderCircle, RotateCcw } from 'lucide-react';
import type { ReviewOverview, ReviewPage, ReviewVersion } from '../shared/content-review';
import type { CourseModule } from '../shared/types';
import { api } from './api';
import { useAccount } from './AccountContext';

const pageLabels: Record<ReviewPage['status'], string> = { pending: '待盘点', queued: '排队中', running: '正在复核', completed: '已盘点', failed: '处理失败' };
const kindLabels = { table: '表格', formula: '公式', figure: '图示', text: '文字复判' };
export function PageReviewPanel({ pdfPage, archivedVersionId }: { pdfPage: number; archivedVersionId?: string }) {
  const canManage = useAccount().user?.role === 'admin';
  const [data, setData] = useState<{ page: ReviewPage; version?: ReviewVersion }>(), [display, setDisplay] = useState<ReviewVersion>();
  const [correction, setCorrection] = useState(''), [error, setError] = useState(''), [sending, setSending] = useState(false);
  const correctionPanel = useRef<HTMLDetailsElement>(null);
  const refresh = useCallback(async () => {
    const next = await api<{ page: ReviewPage; version?: ReviewVersion }>(`/api/content-reviews/pages/${pdfPage}`); setData(next);
    if (archivedVersionId) setDisplay(await api<ReviewVersion>(`/api/content-reviews/versions/${archivedVersionId}`));
    else setDisplay(current => current?.id === next.version?.id ? current : next.version);
  }, [pdfPage, archivedVersionId]);
  useEffect(() => { let active = true; void refresh().catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [refresh]);
  const running = data && ['queued', 'running'].includes(data.page.status);
  useEffect(() => { if (!running) return; const timer = window.setInterval(() => { void refresh().catch(e => setError(e.message)); }, 2500); return () => clearInterval(timer); }, [running, refresh]);
  async function start(correcting = false) {
    setSending(true); setError('');
    try { await api('/api/content-reviews', { pdfPages: [pdfPage], force: true,
      ...(correcting ? { correction: correction.trim(), baseVersionId: data?.page.versionId } : {}) }); setCorrection(''); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setSending(false); }
  }
  async function previous() {
    if (!display?.previousVersionId) return;
    try { setDisplay(await api<ReviewVersion>(`/api/content-reviews/versions/${display.previousVersionId}`)); } catch (e) { setError((e as Error).message); }
  }
  return <section className="page-review-panel" data-review-page={pdfPage} aria-label="本页内容复核">
    <header><div><h3>本页图表与公式</h3><p>书内 {pdfPage - 20} 页 · {data ? pageLabels[data.page.status] : '正在读取'}</p></div>{canManage && !archivedVersionId && <button className="text-button" disabled={sending || !!running || !data} onClick={() => void start()}>{running || sending ? <LoaderCircle size={14} className="spin"/> : <RotateCcw size={14}/>}复核本页</button>}</header>
    {(error || data?.page.error) && <p className="review-error" role="alert">{error || data?.page.error}</p>}
    {display ? <><p className="review-version">复核于 {new Date(display.createdAt).toLocaleString('zh-CN')}{display.id !== data?.page.versionId ? ' · 历史版本' : ''}<br/>AI 原页复核及程序检查，不代表人工审核。</p>
      {!display.verification.coverageComplete && <p className="review-error">盘点仍有遗漏：{display.verification.coverageIssue}</p>}
      {!display.objects.length && <p>本页盘点未发现需单列的图表、公式或隔离文字。</p>}
      {display.objects.map(object => <article className={`review-object ${object.status}`} key={object.id}><div><span>{kindLabels[object.kind]}</span><span>{object.status === 'verified' ? <><CheckCircle2 size={13}/>已通过复核</> : '待解决 · 暂不用于教学'}</span></div><h4>{object.title}</h4>
        {object.kind === 'table' && object.headers.length ? <div className="review-table-scroll"><table><thead><tr>{object.headers.map((cell, i) => <th key={i}>{cell}</th>)}</tr></thead><tbody>{object.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div> : <pre>{object.expression || object.transcription}</pre>}
        {object.kind === 'formula' && <><ul>{object.variables.map((variable, i) => <li key={i}>{variable}</li>)}</ul><p>{object.transcription}</p></>}
        {canManage && !archivedVersionId && <button className="text-button" onClick={() => { setCorrection(`请重新核对「${object.title}」：\n`); if (correctionPanel.current) { correctionPanel.current.open = true; correctionPanel.current.querySelector('textarea')?.focus(); } }}>纠正这一项</button>}
        {!!object.units.length && <p><b>单位：</b>{object.units.join('；')}</p>}{object.conditions && <p><b>适用条件：</b>{object.conditions}</p>}{object.notes && <p>{object.notes}</p>}{object.reason && <p className="review-error">{object.reason}</p>}
      </article>)}
      <div className="review-history"><button className="text-button" disabled={!display.previousVersionId} onClick={() => void previous()}>查看上一版本</button><button className="text-button" disabled={display.id === data?.version?.id} onClick={() => setDisplay(data?.version)}>回到最新版本</button></div>
    </> : data && <p>本页尚无复核结果。启动后将对照原页盘点，再独立核对结构、符号和数值单位。</p>}
    {canManage && !archivedVersionId && <details className="review-correction" ref={correctionPanel}><summary>纠正内容并重新核验</summary><p>说明需要纠正的对象、行列或公式。建议会重新对照原页核验，通过后才发布；旧版本保留。</p><label>纠正建议<textarea aria-label="本页纠正建议" maxLength={12000} value={correction} onChange={e => setCorrection(e.target.value)} placeholder="例如：表格第二行的单位应按原页重新核对……"/></label><button className="primary" disabled={sending || !!running || !correction.trim() || !data} onClick={() => void start(true)}>提交纠正并核验</button></details>}
  </section>;
}

export function ContentReviewDashboard({ modules, onRead }: { modules: CourseModule[]; onRead: (moduleId: string, pdfPage: number) => void }) {
  const canManage = useAccount().user?.role === 'admin';
  const [moduleId, setModuleId] = useState(''), [filter, setFilter] = useState('all'), [data, setData] = useState<ReviewOverview>(), [error, setError] = useState(''), [sending, setSending] = useState(false);
  const refresh = useCallback(async () => setData(await api<ReviewOverview>(`/api/content-reviews${moduleId ? `?moduleId=${encodeURIComponent(moduleId)}` : ''}`)), [moduleId]);
  useEffect(() => { void refresh().catch(e => setError(e.message)); }, [refresh]);
  useEffect(() => { if (!data?.running) return; const timer = window.setInterval(() => { void refresh().catch(e => setError(e.message)); }, 2500); return () => clearInterval(timer); }, [data?.running, refresh]);
  async function start() {
    setSending(true); setError('');
    try { await api('/api/content-reviews', moduleId ? { moduleId } : {}); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setSending(false); }
  }
  return <section className="content-review-dashboard"><span className="eyebrow">TEXTBOOK CONTENT REVIEW</span><h1>回到原页，补齐细节。</h1><p>图表、公式及隔离文字逐项对照教材原页；通过后开放教学，原文疑义保留。</p>
    <div className="book-stats"><span><b>{data?.completed || 0} / {data?.total || 0}</b> 页已盘点</span><span><b>{data?.verified || 0}</b> 项通过</span><span><b>{data?.unresolved || 0}</b> 项待解决</span><span><b>{data?.failed || 0}</b> 页失败</span></div>
    <div className="review-dashboard-controls"><label>复核章节<select aria-label="复核章节" value={moduleId} onChange={e => setModuleId(e.target.value)}><option value="">全书</option>{modules.map(m => <option value={m.id} key={m.id}>{m.chapter} {m.title}</option>)}</select></label><label>处理状态<select aria-label="复核状态筛选" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">全部状态</option><option value="unresolved">含待解决对象</option><option value="coverage">有盘点缺口</option>{Object.entries(pageLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{canManage && <button className="primary" disabled={sending || !!data?.running} onClick={() => void start()}>{sending || data?.running ? <LoaderCircle size={15} className="spin"/> : <RotateCcw size={15}/>}继续未完成复核</button>}{canManage && !!data?.running && <button className="text-button" disabled={sending} onClick={() => { setSending(true); void api('/api/content-reviews/pause', {}).then(refresh).catch(e => setError(e.message)).finally(() => setSending(false)); }}>暂停后续复核</button>}</div>
    <p className="book-progress-note">复核使用已配置的模型，会产生 API 调用；按页保存，离开页面后继续，失败页可重试；暂停会停止后续排队，正在处理的页面完成后保存。</p>{error && <p role="alert">{error}</p>}
    <div className="review-pages">{data?.pages.filter(p => filter === 'all' || filter === 'unresolved' && (p.unresolvedObjects || 0) > 0 || filter === 'coverage' && p.coverageComplete === false || p.status === filter).map(page => <button key={page.pdfPage} onClick={() => onRead(page.moduleId, page.pdfPage)}><BookOpen size={17}/><strong>书内 {page.printedPage} 页</strong><small>{modules.find(m => m.id === page.moduleId)?.chapter} · {pageLabels[page.status]}</small>{page.versionId && <span>通过 {page.verifiedObjects || 0} 项 · 待解决 {page.unresolvedObjects || 0} 项</span>}{page.error && <span>{page.error}</span>}</button>)}</div>
  </section>;
}
