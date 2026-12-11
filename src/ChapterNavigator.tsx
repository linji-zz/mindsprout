import { useRef, type ReactNode, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CourseModule } from '../shared/types';
import { useChapterHeroSize } from './useChapterHeroSize';
import './chapter-hero-size.css';

type Chapter = CourseModule;
type Gesture = { x: number; y: number; chapterId: string; horizontal: boolean };

export function ChapterNavigator({ chapters, chapterId, disabled, onSelect, children }: {
  chapters: Chapter[];
  chapterId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  children: ReactNode;
}) {
  const gesture = useRef<Gesture | null>(null);
  const container = useRef<HTMLElement>(null);
  useChapterHeroSize(container, chapters);
  const index = chapters.findIndex(chapter => chapter.id === chapterId);
  const previous = chapters[index - 1];
  const next = index < 0 ? undefined : chapters[index + 1];

  function startSwipe(event: TouchEvent<HTMLElement>) {
    gesture.current = null;
    if (disabled || event.touches.length !== 1 || index < 0) return;
    if ((event.target as Element).closest('button, a, input, textarea, select, [contenteditable], [data-no-chapter-swipe]')) return;
    if (window.getSelection()?.toString()) return;
    const touch = event.touches[0];
    gesture.current = { x: touch.clientX, y: touch.clientY, chapterId, horizontal: false };
  }

  function moveSwipe(event: TouchEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start) return;
    if (event.touches.length !== 1) { gesture.current = null; return; }
    const dx = Math.abs(event.touches[0].clientX - start.x);
    const dy = Math.abs(event.touches[0].clientY - start.y);
    if (!start.horizontal && Math.max(dx, dy) >= 10) {
      if (dx > dy * 1.5) start.horizontal = true;
      else gesture.current = null;
    }
  }

  function endSwipe(event: TouchEvent<HTMLElement>) {
    const start = gesture.current;
    gesture.current = null;
    if (!start || disabled || start.chapterId !== chapterId || event.touches.length || event.changedTouches.length !== 1) return;
    if (window.getSelection()?.toString()) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
    const target = dx < 0 ? next : previous;
    if (target) onSelect(target.id);
  }

  return <section className="chapter-browser" aria-label="章节导览" ref={container}
    onTouchStart={startSwipe} onTouchMove={moveSwipe} onTouchEnd={endSwipe}
    onTouchCancel={() => { gesture.current = null; }}>
    <button type="button" className="chapter-arrow chapter-arrow-previous" aria-label="上一章"
      title={previous ? `上一章：${previous.title}` : '已经是第一章'} disabled={disabled || !previous}
      onClick={() => previous && onSelect(previous.id)}><ChevronLeft size={24} strokeWidth={1.5}/></button>
    <div className="chapter-browser-content" key={chapterId}>{children}</div>
    <button type="button" className="chapter-arrow chapter-arrow-next" aria-label="下一章"
      title={next ? `下一章：${next.title}` : '已经是最后一章'} disabled={disabled || !next}
      onClick={() => next && onSelect(next.id)}><ChevronRight size={24} strokeWidth={1.5}/></button>
    <div className="chapter-browser-footer">
      <span className="chapter-browser-hint"><span className="chapter-browser-desktop-hint">章节导览</span><span className="chapter-browser-touch-hint">左右滑动切换章节</span></span>
      <span className="chapter-browser-position" role="status" aria-live="polite" aria-atomic="true"
        aria-label={index >= 0 ? `第 ${index + 1} 章，共 ${chapters.length} 章` : '正在加载章节'}>
        <strong>{index >= 0 ? String(index + 1).padStart(2, '0') : '—'}</strong><span aria-hidden="true">/</span>{String(chapters.length).padStart(2, '0')}
      </span>
    </div>
  </section>;
}
