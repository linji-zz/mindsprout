import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, BookOpen, ChevronDown, MessageCircle, RotateCcw, Square, X } from 'lucide-react';
import { AssistantReply } from './AssistantReply';
import type { AssistantContext, AssistantDetail, AssistantMessage } from '../shared/assistant';
import { AssistantApiError, assistantApi, streamAssistant } from './assistant-api';
import './assistant.css';
import { scopedStorage, useAccount } from './AccountContext';
import { illustration } from './illustration-assets';
import { SproutDressing } from './SproutDressing';
import { type AssistantDestination, type AssistantLocation } from '../shared/assistant-guide';

const SESSION_KEY = 'mindsprout-xiaoya-session';
const WELCOME_KEY = 'mindsprout-xiaoya-welcomed';
function readSaved(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
function save(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Chat still works without browser storage. */ } }
const mascot = illustration('assistant', 'xiaoya-wave', '110px');
const avatar = illustration('assistant', 'xiaoya-wave', '43px');
const thinkingAvatar = illustration('assistant', 'xiaoya-thinking', '43px');

export function AssistantWidget({ context, contextLabel, location, navigationBusy = false, onNavigate }: {
  context?: AssistantContext; contextLabel?: string; location: AssistantLocation;
  navigationBusy?: boolean; onNavigate: (target: AssistantDestination) => Promise<boolean>;
}) {
  const { user } = useAccount();
  const storage = scopedStorage(user?.id || 'local');
  const readSaved = (key: string) => storage.getItem(key);
  const save = (key: string, value: string) => storage.setItem(key, value);
  const mounted = useRef(true);
  const [open, setOpen] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [detail, setDetail] = useState<AssistantDetail>();
  const [restoring, setRestoring] = useState(false);
  const [input, setInput] = useState('');
  const [useContext, setUseContext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null), textarea = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null), follow = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const operation = useRef(false);
  const sessionId = useRef<string | undefined>(undefined);
  const isBusy = busy || Boolean(detail?.busy);

  useEffect(() => {
    if (!readSaved(WELCOME_KEY)) { setWelcome(true); save(WELCOME_KEY, 'yes'); }
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => { if (!matchMedia('(pointer: coarse)').matches) textarea.current?.focus(); }, 100);
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); closePanel(); } };
    document.addEventListener('keydown', close);
    return () => { clearTimeout(timer); document.removeEventListener('keydown', close); };
  }, [open]);
  useEffect(() => {
    if (!open || !scroll.current) return;
    if (!detail?.messages.length && !busy) scroll.current.scrollTop = 0;
    else if (follow.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [open, detail, draft, error, busy]);
  // A reload can encounter a still-running request. Keep the restored transcript current.
  useEffect(() => {
    if (!open || !detail?.busy || busy) return;
    let cancelled = false;
    const timer = setInterval(() => {
      void assistantApi<AssistantDetail>(`/sessions/${detail.id}`).then(result => { if (!cancelled) setDetail(result); }).catch(() => {});
    }, 1200);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, detail?.id, detail?.busy, busy]);

  function closePanel() { setOpen(false); setConfirmClear(false); launcher.current?.focus(); }
  async function navigate(target: AssistantDestination) {
    if (isBusy || navigationBusy || navigating) return;
    setNavigating(true);
    try {
      if (await onNavigate(target)) {
        setError('');
        if (matchMedia('(max-width: 640px)').matches) closePanel();
      } else setError('当前暂时无法打开，请先完成页面中的操作后再试。');
    } catch { setError('暂时没能打开这个入口，请稍后重试。'); }
    finally { setNavigating(false); }
  }
  async function restore() {
    const id = sessionId.current || readSaved(SESSION_KEY);
    setRestoring(true); setError('');
    try { const result = await assistantApi<AssistantDetail | null>(id ? `/sessions/${id}` : '/sessions/latest'); if (result) { sessionId.current = result.id; save(SESSION_KEY, result.id); setDetail(result); } }
    catch (e) {
      if (e instanceof AssistantApiError && e.status === 404) { sessionId.current = undefined; save(SESSION_KEY, ''); setDetail(undefined); }
      else setError((e as Error).message);
    } finally { setRestoring(false); }
  }
  function openPanel() { setOpen(true); setWelcome(false); follow.current = true; if (!busy) void restore(); }
  async function stop() {
    controller.current?.abort();
    const id = sessionId.current;
    if (!id) return;
    try { setDetail(await assistantApi<AssistantDetail>(`/sessions/${id}/stop`, {})); setDraft(''); }
    catch (e) { setError((e as Error).message); }
  }
  async function send(event?: FormEvent, suggested?: string) {
    event?.preventDefault();
    const message = (suggested ?? input).trim();
    if (!message || operation.current || isBusy || restoring || clearing) return;
    operation.current = true;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true); setError(''); setDraft(''); setConfirmClear(false); follow.current = true;
    try {
      let id = sessionId.current;
      if (!id) {
        // Retry restoration after connection errors rather than silently replacing saved history.
        const saved = readSaved(SESSION_KEY);
        if (saved) {
          const existing = await assistantApi<AssistantDetail>(`/sessions/${saved}`, undefined, abort.signal);
          if (existing.busy) { setDetail(existing); throw new Error('小芽仍在回答上一条消息，请先停止或稍等。'); }
          id = existing.id; setDetail(existing);
        } else {
          const created = await assistantApi<AssistantDetail>('/sessions', {}, abort.signal);
          id = created.id; setDetail(created);
        }
        sessionId.current = id; save(SESSION_KEY, id);
      }
      const selected = useContext && context ? context : undefined;
      const optimistic: AssistantMessage = { id: 'sending', role: 'user', text: message, status: 'complete', createdAt: new Date().toISOString(), contextLabel: selected ? contextLabel : undefined };
      setDetail(current => current ? { ...current, messages: [...current.messages, optimistic] } : current);
      setInput('');
      const result = await streamAssistant(id, { message, context: selected, location }, event => {
        if (event.type === 'delta') setDraft(text => text + event.text);
        else { setDetail(event.detail); setDraft(''); }
      }, abort.signal);
      setDetail(result); setDraft('');
    } catch (e) {
      if (!mounted.current) return;
      if (!abort.signal.aborted) { setError((e as Error).message); setInput(message); }
      if (sessionId.current) {
        // Wait for cancellation to settle so a quick next send cannot race the previous run.
        const url = `/sessions/${sessionId.current}${abort.signal.aborted ? '/stop' : ''}`;
        await assistantApi<AssistantDetail>(url, abort.signal.aborted ? {} : undefined).then(setDetail).catch(() => {});
      }
      setDraft('');
    } finally { operation.current = false; controller.current = null; setBusy(false); }
  }
  async function clear() {
    if (!detail || isBusy || clearing) return;
    setClearing(true); setError('');
    try { setDetail(await assistantApi<AssistantDetail>(`/sessions/${detail.id}/clear`, {})); setConfirmClear(false); setInput(''); }
    catch (e) { setError((e as Error).message); }
    finally { setClearing(false); }
  }
  const messages = detail?.messages || [];
  return <div className={`xiaoya-widget ${open ? 'is-open' : ''} ${isBusy ? 'is-thinking' : ''}`}>
    {welcome && !open && <div className="xiaoya-welcome"><span>我是小芽，想聊什么？<small>也可以问我，这个系统怎么用。</small></span><button aria-label="收起小芽欢迎语" onClick={() => setWelcome(false)}><X size={13}/></button></div>}
    {open && <section className="xiaoya-panel" role="dialog" aria-labelledby="xiaoya-title" aria-describedby="xiaoya-description">
      <header className="xiaoya-header"><div className="xiaoya-avatar"><img {...(isBusy ? thinkingAvatar : avatar)} decoding="async" alt=""/></div><div className="xiaoya-heading"><h2 id="xiaoya-title">小芽 <span>你的 AI 聊天伙伴</span></h2><p id="xiaoya-description"><i/>{isBusy ? '认真想一想…' : '在这里，陪你慢慢想明白'}</p></div>
        <button className="xiaoya-icon" aria-label="清空小芽聊天" disabled={!messages.length || isBusy || restoring || clearing} onClick={() => setConfirmClear(!confirmClear)}><RotateCcw size={16}/></button>
        <button className="xiaoya-icon" aria-label="收起小芽聊天" onClick={closePanel}><ChevronDown size={20}/></button></header>
      {confirmClear && <div className="xiaoya-clear" role="alert"><span>清空后，这段聊天就找不回来了。</span><div><button onClick={() => setConfirmClear(false)}>保留</button><button onClick={() => void clear()} disabled={clearing}>{clearing ? '清空中…' : '确认清空'}</button></div></div>}
      <div className="xiaoya-messages" ref={scroll} role="log" aria-label="与小芽的聊天记录" aria-live="polite" aria-relevant="additions" aria-busy={isBusy} onScroll={() => { const el = scroll.current; if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70; }}>
        {restoring ? <div className="xiaoya-loading" role="status">正在翻开我们的聊天…</div> : !messages.length && <div className="xiaoya-empty"><div className="xiaoya-portrait"><img {...mascot} decoding="async" alt="背着绿书包、拿着放大镜的小芽"/><span className="xiaoya-spark spark-one">✧</span><span className="xiaoya-spark spark-two">✧</span></div><span className="xiaoya-eyebrow">A LITTLE SPROUT, A LITTLE INSPIRATION</span><h3>嗨，我是小芽。</h3><p>学习里的问号，生活里的小灵感，都可以聊。<br/>想了解功能、找到入口，也可以问我。</p><div className="xiaoya-suggestions">{['这个系统能做什么？', '第一次用，从哪里开始？', '我想复习错题，应该怎么做？', '给正在努力的我一点鼓励'].map(text => <button key={text} disabled={isBusy} onClick={() => void send(undefined, text)}><MessageCircle size={13}/>{text}<span aria-hidden="true">↗</span></button>)}</div></div>}
        {!restoring && messages.map(message => <article key={message.id} className={`xiaoya-message ${message.role}`}>
          <span className="xiaoya-speaker">{message.role === 'assistant' ? '小芽' : '你'}{message.contextLabel && <small><BookOpen size={10}/>{message.contextLabel}</small>}</span>
          <div className="xiaoya-bubble">{message.role === 'assistant' ? <AssistantReply role={user?.role} disabled={isBusy || navigationBusy || restoring || navigating} onNavigate={target => void navigate(target)}>{message.text || (message.status === 'generating' ? '正在想一想…' : message.status === 'error' ? '这次没能回答，试着再问我一次吧。' : '这次回答已停止。')}</AssistantReply> : <p>{message.text}</p>}</div>
          {message.status === 'stopped' && <small className="xiaoya-message-status">已停止回答</small>}{message.status === 'error' && <small className="xiaoya-message-status">回答未完成</small>}
        </article>)}
        {busy && <article className="xiaoya-message assistant xiaoya-live"><span className="xiaoya-speaker">小芽</span><div className="xiaoya-bubble">{draft ? <AssistantReply role={user?.role} disabled onNavigate={target => void navigate(target)}>{draft}</AssistantReply> : <span className="xiaoya-typing" role="status" aria-label="小芽正在思考"><i/><i/><i/></span>}</div></article>}
      </div>
      {error && <div className="xiaoya-error" role="alert"><span>{error}</span><button aria-label="关闭小芽错误提示" onClick={() => setError('')}><X size={13}/></button></div>}
      <form className="xiaoya-composer" onSubmit={event => void send(event)}>
        <label className={`xiaoya-context ${useContext && context ? 'is-selected' : ''}`} title={contextLabel || '进入章节后可使用'}><input type="checkbox" checked={Boolean(useContext && context)} disabled={!context || isBusy} onChange={e => setUseContext(e.target.checked)}/><BookOpen size={13}/><span>结合当前章节</span>{useContext && context && <small title={contextLabel}>{contextLabel}</small>}</label>
        <div className="xiaoya-input-row"><textarea ref={textarea} aria-label="给小芽的消息" maxLength={4000} rows={2} value={input} disabled={restoring || clearing} placeholder="把想说的，告诉小芽…" onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}/>
          {isBusy ? <button type="button" className="xiaoya-send is-stop" aria-label="停止小芽回答" onClick={() => void stop()}><Square size={14} fill="currentColor"/></button> : <button type="submit" className="xiaoya-send" aria-label="发送给小芽" disabled={!input.trim() || restoring || clearing}><ArrowUp size={19}/></button>}</div>
        <div className="xiaoya-input-note"><span>小小陪伴，随时都在</span><span>{input.length > 3500 ? `${input.length}/4000` : 'Enter 发送 · Shift + Enter 换行'}</span></div>
      </form>
    </section>}
    <button ref={launcher} className="xiaoya-launcher" aria-label={open ? '收起小芽助手' : '打开小芽助手'} aria-expanded={open} aria-haspopup="dialog" onClick={() => open ? closePanel() : openPanel()}><span className="xiaoya-launcher-halo"/><SproutDressing compact thinking={isBusy}/><span className="xiaoya-launcher-label"><i/>{isBusy ? '小芽在想…' : '小芽 · 随时聊聊'}</span></button>
  </div>;
}
