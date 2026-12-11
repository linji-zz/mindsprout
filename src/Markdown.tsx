import { lazy, Suspense } from 'react';
import type { Components } from 'react-markdown';

const Renderer = lazy(async () => {
  const [{ default: Markdown }, { default: gfm }] = await Promise.all([import('react-markdown'), import('remark-gfm')]);
  return { default: ({ children, components }: { children: string; components?: Components }) => <Markdown remarkPlugins={[gfm]} components={components}>{children}</Markdown> };
});
export default function CourseMarkdown({ children, components }: { children: string; components?: Components }) {
  return <Suspense fallback={<p>{children}</p>}><Renderer components={components}>{children}</Renderer></Suspense>;
}
