import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, LoaderCircle, RotateCcw, X } from 'lucide-react';
import type { ChapterReading, CourseModule, Source, TextbookReading } from '../shared/types';
import { api } from './api';
import { useAccount } from './AccountContext';
import { useReaderViewport } from './useReaderViewport';
import './reader.css';
import { PageReviewPanel } from './ContentReviewPanel';
import { ReaderMarkControls, ReaderMarkLayer, ResourceButtons, useReaderMarks } from './StudyResources';

export function EvidenceDialog({ source, module, onClose, versionId, textbookSha, scope = 'chapter' }: { source: Source; module?: CourseModule; onClose: () => void; versionId?: string; textbookSha?: string; scope?: 'chapter' | 'book' }) {
  const admin = useAccount().user?.role === 'admin';
  const closeRef = useRef<HTMLButtonElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false), [toolsOpen, setToolsOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reading, setReading] = useState<ChapterReading | TextbookReading>();
  const [page, setPage] = useState(source.pdfPage);
  const [jump, setJump] = useState(source.printedPage);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const [image, setImage] = useState({ page: source.pdfPage, status: 'loading' });
  const [imageAttempt, setImageAttempt] = useState(0);
  const wholeBook = scope === 'book' && !versionId;
  const currentModule = reading && 'modules' in reading ? reading.modules.find(chapter => page >= chapter.pdfPages[0] && page <= chapter.pdfPages[1]) : module;
  const marks = useReaderMarks({ kind:'page',moduleId:currentModule?.id,page,sha:textbookSha,versionId:versionId || (page===source.pdfPage?source.reviewVersionId:undefined),versionKind:versionId?'graph':source.reviewVersionId?'review':undefined });
  const viewport = useReaderViewport(marks.drawing, page);
  const pageView = viewport.ref;
  const requestClose = useCallback(() => setClosing(true), []);
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(onClose, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
    return () => clearTimeout(timer);
  }, [closing, onClose]);
  useEffect(() => {
    let active = true;
    if (!wholeBook && !module) { setPageError('无法确定原页所属章节，暂不能翻页。'); return; }
    void api<ChapterReading | TextbookReading>(versionId ? `/api/knowledge-graphs/versions/${encodeURIComponent(versionId)}/reading` : wholeBook ? '/api/textbook/pages' : `/api/textbook/chapters/${encodeURIComponent(module!.id)}/pages`).then(data => {
      if (!active) return;
      if (!data.pages.some(p => p.pdfPage === source.pdfPage)) { setPageError(wholeBook ? '当前页不在教材页码范围内，暂不能翻页。' : '原引用页不在当前章节中，暂不能翻页。'); return; }
      setReading(data);
    }).catch(() => { if (active) setPageError('教材页码加载失败，请关闭后重新打开教材。'); });
    return () => { active = false; };
  }, [module?.id, source.pdfPage, versionId, wholeBook]);

  const pages = reading?.pages || [{ pdfPage: source.pdfPage, printedPage: source.printedPage }];
  const position = pages.findIndex(p => p.pdfPage === page);
  const current = pages[position] || pages[0];
  const originalPage = page === source.pdfPage;
  const ready = !!reading && !closing;
  const loadingImage = image.page !== page || image.status === 'loading';
  const imageFailed = image.page === page && image.status === 'failed';
  const navigate = useCallback((pdfPage: number) => {
    const target = reading?.pages.find(p => p.pdfPage === pdfPage);
    if (!target || closing) return;
    setError(''); setJump(target.printedPage);
    if (pdfPage === page) return;
    setPage(pdfPage); setImage({ page: pdfPage, status: 'loading' }); setImageAttempt(0);
  }, [reading, page, closing]);
  useEffect(() => { if (pageView.current) pageView.current.scrollTop = 0; }, [page]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    closeRef.current?.focus();
    const listener = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('dialog[open]')) return;
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
      if (e.key === 'Tab') {
        const modal = closeRef.current?.closest('[role="dialog"]');
        const items = Array.from(modal?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') || []).filter(el => el.getClientRects().length > 0);
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', listener); document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', listener); document.body.style.overflow = previousOverflow; previous?.focus(); };
  }, [requestClose]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (!ready || e.defaultPrevented || (e.target as HTMLElement).closest('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const target = pages[position + (e.key === 'ArrowLeft' ? -1 : 1)];
      if (target) navigate(target.pdfPage);
    };
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, [ready, pages, position, navigate]);
  function jumpToPage(e: FormEvent) {
    e.preventDefault();
    const number = /^\d+$/.test(jump.trim()) ? Number(jump.trim()) : NaN;
    const target = reading?.pages.find(p => Number(p.printedPage) === number);
    if (!Number.isSafeInteger(number) || !target) {
      setError(`请输入${wholeBook ? '全书' : '本章'}书内 ${pages[0].printedPage}–${pages.at(-1)!.printedPage} 页之间的整数页码。`); return;
    }
    navigate(target.pdfPage);
  }

  return <div className={`modal-backdrop reader-backdrop ${closing ? 'is-closing' : ''}`} onClick={requestClose}>
    <section className={`evidence-dialog reader-dialog ${fullscreen ? 'reader-fullscreen' : ''}`} role="dialog" aria-modal="true" aria-labelledby="evidence-title" onClick={e => e.stopPropagation()}>
      <header><div><span className="eyebrow">TEXTBOOK SOURCE</span><h2 id="evidence-title">{source.reviewVersionId ? '教材复核内容' : source.sourceId ? '教材原文' : '教材阅读'}</h2></div><div className="reader-header-actions"><button className="text-button" aria-pressed={fullscreen} onClick={() => setFullscreen(!fullscreen)}>{fullscreen ? '退出全屏' : '全屏'}</button><button className="icon-button" aria-label="关闭原文" ref={closeRef} onClick={requestClose}><X size={20}/></button></div></header>
      <div className="evidence-summary"><BookOpen size={20}/><div><strong>《{source.title}》 · {currentModule ? `${currentModule.chapter} ${currentModule.title}` : source.section}</strong><p>{source.edition} · <output aria-live="polite" aria-atomic="true">书内 {current.printedPage} 页 / PDF 第 {page} 页</output></p></div>{versionId ? <span className="graph-archive-label">图谱生成时的教材版本</span> : <a href={`/api/textbook.pdf#page=${page}`} target="_blank" rel="noreferrer">新窗口打开 <ExternalLink size={13}/></a>}</div>
      <div className="reader-actions" aria-label="阅读工具">
        <div className="reader-zoom-controls"><button aria-label="缩小" disabled={viewport.zoom <= .25} onClick={() => viewport.resize(viewport.zoom - .25)}>−</button><output aria-label="阅读缩放比例">{Math.round(viewport.zoom * 100)}%</output><button aria-label="放大" disabled={viewport.zoom >= 4} onClick={() => viewport.resize(viewport.zoom + .25)}>＋</button><button aria-pressed={viewport.fit === 'width'} onClick={() => viewport.setFit('width')}>适应宽度</button><button aria-pressed={viewport.fit === 'page'} onClick={() => viewport.setFit('page')}>适应整页</button></div>
        <button aria-expanded={detailsOpen} aria-controls="reader-details" onClick={() => setDetailsOpen(!detailsOpen)}>引用与说明</button>
        {currentModule && <button aria-expanded={toolsOpen} aria-controls="reader-tools" onClick={() => { setToolsOpen(!toolsOpen); marks.setDrawing(false); marks.cancel(); }}>笔记与标注</button>}
        {admin && !versionId && <button aria-expanded={reviewOpen} onClick={() => setReviewOpen(!reviewOpen)}>本页复核</button>}
      </div>
      <div className="reader-details" id="reader-details" hidden={!detailsOpen}>
      {source.sourceId ? <><div className="reader-citation"><span>原引用：{source.section} · 书内 {source.printedPage} 页</span><button className="text-button" disabled={!ready || originalPage} onClick={() => navigate(source.pdfPage)}><RotateCcw size={13}/>回到引用页</button></div><blockquote aria-label="引用摘录">{source.reviewVersionId && <small className="review-transcription-label">以下为 AI 对照原页复核的结构化转录／图示说明，可结合归档原页核对。</small>}{source.quote}</blockquote></> : <div className="evidence-note">{source.quote}</div>}
      </div>
      <div className="reader-tools" id="reader-tools" hidden={!toolsOpen}>
      {currentModule && <ReaderMarkControls model={marks}/>}
      {module && source.sourceId && page===source.pdfPage && <div className="reader-personal-tools"><span>引用摘录</span><ResourceButtons target={{kind:'citation',moduleId:module.id,page,sha:textbookSha,source,versionId:source.reviewVersionId,versionKind:source.reviewVersionId?'review':undefined}} title={`${source.section} · 引用摘录`} body={source.quote}/></div>}
      </div>
      <div className={`pdf-page-view ${marks.drawing ? 'reader-drawing' : 'reader-panning'}`} ref={pageView} aria-busy={loadingImage} {...viewport.gestures}>
        {loadingImage && <p className="reader-image-status" role="status"><LoaderCircle size={15} className="spin"/>正在加载原页……</p>}
        {imageFailed && <div className="reader-image-status" role="alert">本页图像加载失败。<button className="text-button" onClick={() => { setImage({ page, status: 'loading' }); setImageAttempt(n => n + 1); }}>重试加载</button></div>}
        <div className="page-image-wrap" style={{ width: viewport.width }}><img draggable={false} key={`${page}:${imageAttempt}`} hidden={imageFailed} alt={`教材原页：PDF第${page}页，书内${current.printedPage}页`} src={`${versionId ? `/api/knowledge-graphs/versions/${encodeURIComponent(versionId)}/pages` : admin && originalPage && source.reviewVersionId ? `/api/content-reviews/versions/${encodeURIComponent(source.reviewVersionId)}/pages` : '/api/textbook/pages'}/${page}.png${imageAttempt ? `?retry=${imageAttempt}` : ''}`} onLoad={e => { viewport.setRatio(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth); setImage({ page, status: 'loaded' }); }} onError={() => setImage({ page, status: 'failed' })}/>
          {originalPage && !loadingImage && !imageFailed && source.bbox && source.pageWidth && source.pageHeight ? <span className="source-highlight" style={{ left: `${100 * source.bbox[0] / source.pageWidth}%`, top: `${100 * source.bbox[1] / source.pageHeight}%`, width: `${100 * (source.bbox[2] - source.bbox[0]) / source.pageWidth}%`, height: `${100 * (source.bbox[3] - source.bbox[1]) / source.pageHeight}%` }}/> : null}
          {currentModule && !loadingImage && !imageFailed && <ReaderMarkLayer model={marks}/>}
        </div>
        {admin && reviewOpen && !versionId && <PageReviewPanel key={page} pdfPage={page} archivedVersionId={originalPage ? source.reviewVersionId : undefined}/>}
      </div>
      <nav className="reader-toolbar" aria-label="教材翻页">
        <div className="reader-page-buttons"><button disabled={!ready || position <= 0} onClick={() => navigate(pages[position - 1].pdfPage)}><ChevronLeft size={16}/>上一页</button><span>{position + 1} / {pages.length} 页</span><button disabled={!ready || position >= pages.length - 1} onClick={() => navigate(pages[position + 1].pdfPage)}>下一页<ChevronRight size={16}/></button></div>
        <form className="reader-jump" onSubmit={jumpToPage}><label htmlFor="reader-page-input">书内页码</label><input id="reader-page-input" inputMode="numeric" value={jump} disabled={!ready} aria-describedby={error ? 'reader-page-error' : 'reader-range'} aria-invalid={!!error} onChange={e => { setJump(e.target.value); setError(''); }}/><button type="submit" disabled={!ready}>跳转</button></form>
        <p className="reader-range" id="reader-range">{wholeBook ? '全书' : '本章'}书内 {pages[0].printedPage}–{pages.at(-1)!.printedPage} 页 · {wholeBook ? '可跨章节翻页' : '翻页限于本章'}</p>
        {(error || pageError) && <p className="reader-error" id="reader-page-error" role="alert">{error || pageError}</p>}
      </nav>
    </section>
  </div>;
}
