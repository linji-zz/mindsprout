import type { ModelThinking, ThinkingProgress, ThinkingStatus, Trace } from './types.ts';

export function finishThinking(thinking: ModelThinking, status: ThinkingStatus, now = Date.now()): ModelThinking {
  const ended = status === 'completed' || status === 'stopped' || status === 'failed';
  return { ...thinking, status, segments: ended ? thinking.segments.map(segment => segment.status === 'running'
    ? { ...segment, status: status === 'completed' ? 'completed' : status, durationMs: now - segment.startedAt } : segment) : thinking.segments };
}

export function applyThinkingProgress(current: ModelThinking | undefined, event: ThinkingProgress): ModelThinking {
  const thinking = current ?? { enabled: true, status: 'waiting', segments: [] };
  if (event.type === 'thinking-status')
    return finishThinking({ ...thinking, enabled: event.enabled, withheld: event.withheld }, event.status);
  const previous = thinking.segments.find(segment => segment.id === event.segment.id);
  const segment = { ...event.segment, text: (previous?.text ?? '') + event.delta };
  return { ...thinking, status: segment.status === 'running' ? 'thinking' : thinking.status,
    segments: previous ? thinking.segments.map(item => item.id === segment.id ? segment : item) : [...thinking.segments, segment] };
}

// Strip private reasoning before publishing quizzes or strict inquiry turns.
export function withholdThinking(trace: Trace): Trace {
  return trace.thinking ? { ...trace, thinking: { ...trace.thinking, segments: [], withheld: true } } : trace;
}
