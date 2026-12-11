import { BookOpen, ArrowUpRight, MessageCircleQuestion, CheckCircle2 } from 'lucide-react';
import { inquiryStageLabels, inquiryStages, type Inquiry, type InquiryState, type Source } from '../shared/types';
import { RevealText } from './RevealText';
import './inquiry.css';

export function InquiryProgress({ state }: { state: InquiryState }) {
  return <section className="inquiry-progress" aria-label="启思对话进度">
    <div><MessageCircleQuestion size={18} aria-hidden="true"/><strong>启思对话</strong><span>苏格拉底式学习</span></div>
    <p>探究目标：{state.goal}</p>
    <ol>{inquiryStages.map((stage, index) => <li key={stage} aria-current={state.stage === stage ? 'step' : undefined}
      className={index < inquiryStages.indexOf(state.stage) ? 'done' : ''}>{inquiryStageLabels[stage]}</li>)}</ol>
    <small>{state.completedCount > 0 ? `已完成 ${state.completedCount} 次探究 · ` : ''}每轮一个问题 · 进度已保存</small>
  </section>;
}

export function InquiryView({ inquiry, sources, onOpen }: { inquiry: Inquiry; sources: Source[]; onOpen: (source: Source) => void }) {
  return <div className="answer-content inquiry-content">
    <div className="inquiry-stage">{inquiry.stage === 'completed' ? <CheckCircle2 size={16}/> : <MessageCircleQuestion size={16}/>}
      <span>{inquiry.insufficient ? '先确认教材范围' : inquiryStageLabels[inquiry.stage]}</span></div>
    <h3><RevealText>{inquiry.goal}</RevealText></h3>
    {inquiry.acknowledgement && <p className="inquiry-acknowledgement"><RevealText>{inquiry.acknowledgement}</RevealText></p>}
    {inquiry.notice && <p className="answer-notice"><RevealText>{inquiry.notice}</RevealText></p>}
    {inquiry.question && <div className="check-question inquiry-question"><MessageCircleQuestion size={19} aria-hidden="true"/><p><RevealText>{inquiry.question}</RevealText></p></div>}
    {sources.length > 0 && <details className="inquiry-sources"><summary><BookOpen size={14} aria-hidden="true"/>按需查阅教材出处</summary>
      <div className="sources">{sources.map((source, index) => <button className="source-chip" key={index} onClick={() => onOpen(source)}
        title="主动查阅教材原文"><BookOpen size={12}/>书内 {source.printedPage} 页<span>· {source.section}</span><ArrowUpRight size={12}/></button>)}</div>
    </details>}
    {inquiry.stage === 'completed' && <p className="inquiry-completed-note">本次探究已完成。后续可通过练习继续检验理解。</p>}
  </div>;
}
