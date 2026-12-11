import { useEffect, useState } from 'react';
import { Check, ChevronDown, Circle, CircleAlert, LoaderCircle, Sparkles, Wrench, BookOpen } from 'lucide-react';
import type { ActivityStep, AnswerDraft, ModelThinking } from '../shared/types';
import Markdown from './Markdown';

const toolLabels: Record<string, string> = {
  search_textbook: '检索教材', read_evidence: '读取教材原文',
  validate_citations: '核验引用', get_learning_progress: '读取学习进度',
};
export type Phase = 'connecting' | 'generating' | 'verifying' | 'repairing' | 'completed' | 'failed';
export interface LiveRun { phase: Phase; steps: ActivityStep[]; draft?: AnswerDraft; startedAt: number; thinking?: ModelThinking }
const seconds = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(1)} 秒`;

export function LearningActivity({ steps, phase = 'completed', startedAt, durationMs }: {
  steps: ActivityStep[]; phase?: Phase; startedAt: number; durationMs?: number;
}) {
  const [now, setNow] = useState(Date.now());
  const active = phase !== 'completed' && phase !== 'failed';
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [active]);
  const running = steps.filter(s => s.status === 'running').at(-1);
  const label = phase === 'failed' ? '本次未完成，记录已保留'
    : phase === 'completed' ? '学习内容已准备好'
    : phase === 'repairing' ? '正在修正草稿，重新核对教材'
    : phase === 'verifying' ? '正在核对教材与引用'
    : running?.kind === 'tool' ? (toolLabels[running.name] || '正在查阅课程资料')
    : running?.kind === 'skill' ? `正在使用${running.name}` : '正在准备学习内容';
  const completed = steps.filter(s => s.kind === 'tool' && s.status === 'completed').length;
  return <details className={`learning-activity ${active ? 'is-active' : ''} ${phase === 'failed' ? 'has-failed' : ''}`}>
    <summary>
      <span className="activity-symbol">{active ? <LoaderCircle className="spin" size={15}/> : phase === 'failed' ? <CircleAlert size={15}/> : <Check size={15}/>}</span>
      <span className="activity-summary"><span role="status" aria-live="polite">{label}</span><small>{completed ? `已完成 ${completed} 次教材查阅` : '教材与学习过程'} · 查看步骤</small></span>
      <time>{seconds(durationMs ?? now - startedAt)}</time><ChevronDown className="activity-chevron" size={14}/>
    </summary>
    <ol className="activity-steps">{steps.length ? steps.map(step => {
      const Icon = step.kind === 'skill' ? Sparkles : step.kind === 'tool' ? Wrench : BookOpen;
      return <li key={step.id} className={`activity-step ${step.status}`}>
        <span className="step-state">{step.status === 'running' && active ? <LoaderCircle className="spin" size={13}/> : step.status === 'completed' ? <Check size={13}/> : step.status === 'failed' ? <CircleAlert size={13}/> : <Circle size={13}/>}</span>
        <Icon size={13}/><span>{toolLabels[step.name] || step.name}<small>{step.kind === 'skill' ? '学习技能' : step.kind === 'tool' ? '教材工具' : '内容核对'}</small></span>
      </li>;
    }) : <li className="activity-empty">正在连接学习助手…</li>}</ol>
  </details>;
}

export function LiveAnswer({ answer, phase }: { answer: AnswerDraft; phase: Phase }) {
  return <article className="message assistant live-answer" aria-label="正在生成的回答" aria-busy="true">
    <div className="assistant-label"><span><Sparkles size={16}/></span>知芽<small className="draft-status">{phase === 'verifying' ? '正在核对教材' : '正在生成 · 待核对教材'}</small></div>
    <div className="answer-content streaming-content">
      {answer.title && <h3>{answer.title}</h3>}
      {answer.blocks.map((block, index) => <section className="answer-block" key={index}>{block.heading && <h4>{block.heading}</h4>}<Markdown>{block.text}</Markdown></section>)}
      {answer.notice && <p className="answer-notice">{answer.notice}</p>}
      {answer.checkQuestion && <div className="check-question"><p>{answer.checkQuestion}</p></div>}
      <span className="stream-caret" aria-hidden="true"/>
      <p className="draft-note"><BookOpen size={12}/>正在核对教材，完成后可查看引用。</p>
    </div>
  </article>;
}
