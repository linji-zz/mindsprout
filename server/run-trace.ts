import type { ActivityStep, AgentProgress, Mode, ModelThinking, RunOptions, ThinkingStatus, Trace } from '../shared/types.ts';
import { applyThinkingProgress, finishThinking } from '../shared/thinking.ts';

/** Capture progress independently of success, including cancellation and grading retries. */
export class RunTrace {
  readonly options: RunOptions;
  private started = Date.now();
  private steps = new Map<string, ActivityStep>();
  private thinking: ModelThinking;
  private offset: number;
  private receivedThinking = false;
  constructor(private mode: Mode, options: RunOptions, private hidden = false, previous?: Trace) {
    this.thinking = { enabled: options.thinking ?? true, status: 'waiting', segments: previous?.thinking?.segments ?? [] };
    this.offset = Math.max(0, ...this.thinking.segments.map(segment => segment.attempt));
    this.options = { ...options, onProgress: event => {
      if (this.hidden && event.type === 'draft') return;
      if (event.type === 'step') this.steps.set(event.step.id, event.step);
      if (event.type === 'thinking' || event.type === 'thinking-status') {
        this.receivedThinking = true;
        if (event.type === 'thinking') event = { ...event, segment: { ...event.segment, attempt: event.segment.attempt + this.offset } };
        this.thinking = applyThinkingProgress(this.thinking, event);
        if (this.hidden && event.type === 'thinking') {
          if (event.segment.status === 'running') options.onProgress?.({ type: 'thinking-status', enabled: this.thinking.enabled, status: 'thinking', withheld: true });
          return;
        }
        if (this.hidden && event.type === 'thinking-status') event = { ...event, withheld: true };
      }
      options.onProgress?.(event);
    } };
    options.onProgress?.({ type: 'thinking-status', enabled: this.thinking.enabled, status: 'waiting', ...(hidden ? { withheld: true } : {}) });
  }
  finish(status: ThinkingStatus, trace?: Trace): Trace {
    if (!this.receivedThinking && trace?.thinking) this.thinking = { ...trace.thinking, segments: [
      ...this.thinking.segments, ...trace.thinking.segments.map(segment => ({ ...segment, attempt: segment.attempt + this.offset })),
    ] };
    return { skill: this.mode, tools: [], evidenceIds: [], durationMs: Date.now() - this.started,
      steps: [...this.steps.values()].map(step => step.status === 'running'
        ? { ...step, status: status === 'completed' ? 'completed' : 'failed', durationMs: Date.now() - step.startedAt } : step),
      ...trace, thinking: finishThinking(this.thinking, status) };
  }
}
