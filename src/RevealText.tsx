import { createContext, useContext, useEffect, useState } from 'react';
import Markdown from './Markdown';

export const RevealContext = createContext(false);

// Quiz and feedback text reaches this component only after server validation.
export function RevealText({ children: text, markdown = false }: { children: string; markdown?: boolean }) {
  const animate = useContext(RevealContext);
  const [length, setLength] = useState(() => animate ? 0 : text.length);
  useEffect(() => {
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) { setLength(text.length); return; }
    let frame = 0, start: number | undefined;
    const duration = Math.min(1400, Math.max(250, [...text].length * 12));
    const tick = (now: number) => {
      start ??= now;
      const next = Math.min(text.length, Math.ceil(text.length * (now - start) / duration));
      setLength(next);
      if (next < text.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, animate]);
  const visible = text.slice(0, animate ? length : text.length).replace(/[\uD800-\uDBFF]$/, '');
  return markdown ? <Markdown>{visible}</Markdown> : <>{visible}</>;
}
