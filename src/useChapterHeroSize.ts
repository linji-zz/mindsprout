import { useLayoutEffect, type RefObject } from 'react';
import type { CourseModule } from '../shared/types';

const fallbackSummary = '沿着教材的脉络，认识食物与营养。通过讲解、练习与复习，逐步建立自己的知识体系。';

/** Reserve the same content space for every chapter at the current responsive width. */
export function useChapterHeroSize(container: RefObject<HTMLElement | null>, chapters: CourseModule[]) {
  // The caller may recreate the array on render; only content changes need new measurements.
  const content = JSON.stringify(chapters);
  useLayoutEffect(() => {
    const root = container.current;
    if (!root || !chapters.length) return;
    let frame = 0, disposed = false;
    const measure = () => {
      frame = 0;
      if (disposed) return;
      const hero = root.querySelector<HTMLElement>('.chapter-hero');
      if (!hero || !hero.getBoundingClientRect().width) return;
      const minimum = parseFloat(getComputedStyle(hero).minHeight) || 0;
      const host = document.createElement('div');
      host.className = 'chapter-size-measure';
      host.inert = true;
      host.setAttribute('aria-hidden', 'true');
      host.style.width = `${hero.getBoundingClientRect().width}px`;
      host.style.setProperty('--chapter-hero-height', 'auto');
      const copies = chapters.map(chapter => {
        const copy = hero.cloneNode(true) as HTMLElement;
        copy.style.minHeight = '0';
        copy.querySelector('.chapter-illustration')?.remove();
        copy.querySelector('h1')!.textContent = chapter.title;
        copy.querySelector('.eyebrow')!.textContent = chapter.chapter;
        copy.querySelector('.hero-copy > p')!.textContent = chapter.summary || fallbackSummary;
        const tag = copy.querySelector('.hero-tags > span')!;
        const icon = tag.querySelector('svg')?.cloneNode(true);
        tag.replaceChildren(...(icon ? [icon] : []), document.createTextNode(`${chapter.chapter} · ${chapter.title}`));
        copy.querySelector('.hero-tags > span + span')!.textContent = `${chapter.sections.length} 个知识主题`;
        copy.querySelector('.chapter-focus strong')!.textContent = '全章学习';
        host.append(copy);
        return copy;
      });
      root.append(host);
      try {
        const height = Math.ceil(Math.max(minimum, ...copies.map(copy => copy.getBoundingClientRect().height)));
        root.style.setProperty('--chapter-hero-height', `${height}px`);
      } finally { host.remove(); }
    };
    const schedule = () => { if (!disposed && !frame) frame = requestAnimationFrame(measure); };
    measure();
    let width = root.getBoundingClientRect().width;
    const observer = new ResizeObserver(entries => {
      const next = entries[0]?.contentRect.width;
      if (next !== undefined && next !== width) { width = next; schedule(); }
    });
    observer.observe(root);
    window.addEventListener('resize', schedule);
    document.fonts.addEventListener('loadingdone', schedule);
    void document.fonts.ready.then(schedule);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      document.fonts.removeEventListener('loadingdone', schedule);
    };
  }, [content, container]);
}
