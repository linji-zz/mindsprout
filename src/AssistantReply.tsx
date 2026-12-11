import type { Account } from '../shared/accounts';
import { assistantDestinationFromHref, type AssistantDestination } from '../shared/assistant-guide';
import CourseMarkdown from './Markdown';

export function AssistantReply({ children, role, disabled, onNavigate }: {
  children: string; role?: Account['role']; disabled: boolean; onNavigate: (target: AssistantDestination) => void;
}) {
  return <CourseMarkdown components={{ a: ({ href, children }) => {
    const destination = assistantDestinationFromHref(href, role);
    if (destination) return <button type="button" className="xiaoya-entry" disabled={disabled} onClick={() => onNavigate(destination.id)}>打开{destination.label} <span aria-hidden="true">↗</span></button>;
    // Unknown or forbidden internal links must never reload the app or bypass its navigation.
    if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>;
    return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  } }}>{children}</CourseMarkdown>;
}
