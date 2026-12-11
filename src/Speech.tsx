import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Brain, LoaderCircle, Pause, Play, RotateCcw, Square, Volume2, X } from 'lucide-react';
import { ThinkingContext } from './Thinking';
import { speechVoices, type SpeechTarget, type SpeechVoice } from '../shared/speech';
import { initialSpeechState, sameSpeech, SpeechPlayer, type SpeechSelection, type SpeechState } from './speech-player';
import './speech.css';
import { scopedStorage, useAccount } from './AccountContext';
import { defaultTheme, ThemePicker, useTheme } from './Theme';

const autoKey = 'zhiyang-tts-auto', rateKey = 'zhiyang-tts-rate', voiceKey = 'zhiyang-tts-voice', streamKey = 'zhiyang-tts-stream';
function saved(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
function save(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Preferences are optional. */ } }

export function useSpeech() {
  const storage = scopedStorage(useAccount().user?.id || 'local');
  const saved = (key: string) => storage.getItem(key);
  const save = (key: string, value: string) => storage.setItem(key, value);
  const [state, setState] = useState<SpeechState>(initialSpeechState);
  const [automatic, setAutomatic] = useState(() => saved(autoKey) === 'true');
  const [voice, setVoice] = useState<SpeechVoice>(() => speechVoices.find(v => v === saved(voiceKey)) || '茉莉');
  const [streaming, setStreaming] = useState(() => saved(streamKey) !== 'false');
  const autoRef = useRef(automatic);
  const ref = useRef<SpeechPlayer | null>(null);
  if (!ref.current) ref.current = new SpeechPlayer(setState);
  const player = ref.current;
  player.configure({ voice, streaming });
  useEffect(() => { player.setRate(Number(saved(rateKey)) || 1); return () => player.stop(); }, [player]);
  return { state, player, automatic, voice, streaming,
    setAutomatic(value: boolean) { autoRef.current = value; setAutomatic(value); save(autoKey, String(value)); },
    setRate(value: number) { player.setRate(value); save(rateKey, String(value)); },
    setVoice(value: SpeechVoice) { setVoice(value); save(voiceKey, value); },
    setStreaming(value: boolean) { setStreaming(value); save(streamKey, String(value)); },
    resetDefaults() {
      autoRef.current = false; setAutomatic(false); save(autoKey, 'false');
      player.setRate(1); save(rateKey, '1'); setVoice('茉莉'); save(voiceKey, '茉莉');
      setStreaming(true); save(streamKey, 'true');
    },
    autoPlay(target: SpeechSelection) { if (autoRef.current) void player.start(target); },
  };
}
type SpeechControls = ReturnType<typeof useSpeech> & { sessionId?: string };
export const SpeechContext = createContext<SpeechControls | null>(null);

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const appearance = useTheme();
  const controls = useContext(SpeechContext);
  const thinking = useContext(ThinkingContext);
  const panel = useRef<HTMLElement>(null), close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; close.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key === 'Tab') {
        const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]') || []).filter(el => el.getClientRects().length);
        const first = items[0], last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); document.body.style.overflow = overflow; previous?.focus(); };
  }, [onClose]);
  if (!controls) return null;
  return <div className="settings-backdrop" onClick={onClose}>
    <section className="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title" ref={panel} onClick={e => e.stopPropagation()}>
      <header><div><span className="eyebrow">PREFERENCES</span><h2 id="settings-title">设置</h2></div><button className="settings-close" aria-label="关闭设置" ref={close} onClick={onClose}><X size={21}/></button></header>
      <div className="settings-body"><ThemePicker/>{thinking && <fieldset><legend><Brain size={18}/>学习对话</legend>
        <label className="settings-toggle"><span><strong>模型思考</strong><small id="model-thinking-help">启用模型支持的思考模式并展示返回内容，可能增加等待时间。下次学习请求生效，已有思考记录仍可查看。</small></span><input type="checkbox" aria-label="模型思考" aria-describedby="model-thinking-help" checked={thinking.enabled} onChange={e => thinking.setEnabled(e.target.checked)}/></label>
      </fieldset>}<fieldset><legend><Volume2 size={18}/>语音朗读</legend>
        <label className="settings-toggle"><span><strong>自动朗读新回复</strong><small id="speech-auto-help">新回复核验完成后自动播放，历史记录保持静默。</small></span><input type="checkbox" aria-label="自动朗读新回复" aria-describedby="speech-auto-help" checked={controls.automatic} onChange={e => controls.setAutomatic(e.target.checked)}/></label>
        <label className="settings-toggle"><span><strong>流式输出</strong><small id="speech-stream-help">边合成边播放，更快听到内容。关闭后，每段生成完成再播放。</small></span><input type="checkbox" aria-label="流式输出" aria-describedby="speech-stream-help" checked={controls.streaming} onChange={e => controls.setStreaming(e.target.checked)}/></label>
        <label className="settings-select"><span><strong>朗读倍速</strong><small>按自己的节奏收听。</small></span><select aria-label="朗读倍速" value={controls.state.rate} onChange={e => controls.setRate(Number(e.target.value))}>
          {[0.75, 1, 1.25, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
        </select></label>
        <label className="settings-select"><span><strong>朗读音色</strong><small>音色和流式输出从下一次朗读生效。</small></span><select aria-label="朗读音色" value={controls.voice} onChange={e => controls.setVoice(e.target.value as SpeechVoice)}>
          {speechVoices.map(voice => <option key={voice} value={voice}>{voice}</option>)}
        </select></label>
      </fieldset><p className="settings-saved">设置自动保存到当前浏览器。</p></div>
      <footer><button className="settings-reset" onClick={() => { controls.resetDefaults(); thinking?.setEnabled(true); appearance.setTheme(defaultTheme); }}><RotateCcw size={15}/>恢复默认设置</button><button className="primary" onClick={onClose}>完成</button></footer>
    </section>
  </div>;
}

export function SpeechButton({ target }: { target: SpeechTarget }) {
  const controls = useContext(SpeechContext);
  if (!controls?.sessionId) return null;
  const selection = { ...target, sessionId: controls.sessionId }, { state, player } = controls;
  const selected = sameSpeech(state.target, selection), active = selected && ['loading', 'playing', 'paused'].includes(state.status);
  return <div className="speech-controls" data-speech-id={target.id}>
    {!active && <button className="speech-button" onClick={() => void player.start(selection)}>
      {selected ? <RotateCcw size={15}/> : <Volume2 size={15}/>}{selected ? '重新朗读' : '朗读'}
    </button>}
    {active && <>
      {state.status === 'loading' ? <span className="speech-status" role="status"><LoaderCircle size={14} className="spin"/>正在生成朗读…</span>
        : <button className="speech-button" onClick={() => state.status === 'playing' ? player.pause() : void player.resume()}>
          {state.status === 'playing' ? <Pause size={15}/> : <Play size={15}/>}{state.status === 'playing' ? '暂停朗读' : '继续朗读'}
        </button>}
      <button className="speech-button" onClick={() => player.stop()}><Square size={13}/>停止朗读</button>
      <span className="speech-progress" role="status">第 {state.part || 1} / {state.total || '…'} 段</span>
    </>}
    {selected && state.message && <span className="speech-error" role={state.status === 'error' ? 'alert' : 'status'}>{state.message}</span>}
    {selected && state.status === 'ended' && <span className="speech-status" role="status">朗读完毕</span>}
  </div>;
}
