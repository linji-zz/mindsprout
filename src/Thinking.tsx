import { createContext, useContext, useState } from 'react';
import { Brain, ChevronDown, LoaderCircle } from 'lucide-react';
import type { ModelThinking } from '../shared/types';
import './thinking.css';
import { scopedStorage, useAccount } from './AccountContext';

const preferenceKey = 'zhiyang-model-thinking';
export function useThinking() {
  const localStorage = scopedStorage(useAccount().user?.id || 'local');
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(preferenceKey) !== 'false'; } catch { return true; }
  });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  function change(value: boolean) {
    setEnabled(value);
    try { localStorage.setItem(preferenceKey, String(value)); } catch { /* Browser storage is optional. */ }
  }
  return { enabled, setEnabled: change, expanded, setExpanded };
}
export const ThinkingContext = createContext<ReturnType<typeof useThinking> | null>(null);

const labels = { waiting: '正在准备', thinking: '正在思考', answering: '正在生成回答', completed: '已完成', stopped: '已停止', failed: '未完成' };
const segmentLabels = { running: '思考中', completed: '已完成', stopped: '已停止', failed: '未完成' };

export function ThinkingPanel({ thinking, live = false }: { thinking?: ModelThinking; live?: boolean }) {
  const controls = useContext(ThinkingContext);
  const identity = thinking?.segments[0]?.id;
  const [manual, setManual] = useState<boolean | undefined>(() => identity ? controls?.expanded[identity] : undefined);
  if (!thinking || (!thinking.enabled && !thinking.segments.length)) return null;
  const active = live && ['waiting', 'thinking', 'answering'].includes(thinking.status);
  const open = manual ?? (live && thinking.status === 'thinking' && !thinking.withheld);
  return <details className={`model-thinking ${active ? 'is-active' : ''}`} open={open}>
    <summary onClick={event => {
      event.preventDefault(); setManual(!open);
      if (identity) controls?.setExpanded(current => ({ ...current, [identity]: !open }));
    }}>
      {active && thinking.status !== 'answering' ? <LoaderCircle className="spin" size={15}/> : <Brain size={15}/>}
      <span>模型思考<small role="status">{labels[thinking.status]}</small></span>
      <ChevronDown className="thinking-chevron" size={14}/>
    </summary>
    <div className="thinking-content">
      {thinking.withheld ? <p className="thinking-note">为避免提前看到答案，本轮思考内容暂不展示。</p>
        : thinking.segments.some(segment => segment.text) ? thinking.segments.map((segment, index) => <section className="thinking-segment" key={segment.id}>
          <div className="thinking-segment-label">第 {index + 1} 段 · {segment.attempt > 1 ? `第 ${segment.attempt} 轮生成 · ` : ''}{segmentLabels[segment.status]}</div>
          <div className="thinking-text">{segment.text || '正在等待思考内容…'}</div>
        </section>) : <p className="thinking-note">{active && thinking.status !== 'answering' ? '正在等待模型返回思考内容…' : '模型未返回可展示的思考内容。'}</p>}
      {thinking.segments.some(segment => segment.text) && !thinking.withheld && <p className="thinking-note">模型返回的思考内容，可能包含尚未核对的推断；请结合最终回答和教材依据阅读。</p>}
    </div>
  </details>;
}
