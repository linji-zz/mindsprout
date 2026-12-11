import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowRight, Check, FastForward, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { collectibles, collectionThemes, rarityLabels } from '../shared/achievements';
import { CollectionAudio } from './collection-audio';
import { revealScore, resultRarity, type RevealSession } from './collection-reveal';
import { SproutDressing } from './SproutDressing';
import './collection-reveal.css';

const soundKey = 'mindsprout.collection.sound';
const speedKey = 'mindsprout.collection.speed';
const seenKey = 'mindsprout.collection.seen';
function preference(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
function savePreference(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Preferences are optional in private browsing. */ } }

export function useCollectionSound() {
  const [audio] = useState(() => new CollectionAudio());
  const [enabled, setEnabled] = useState(() => preference(soundKey) !== 'off');
  const [starting, setStarting] = useState(false), [message, setMessage] = useState('');
  useEffect(() => {
    const silence = () => { if (document.hidden) audio.stop(); };
    document.addEventListener('visibilitychange', silence);
    return () => { document.removeEventListener('visibilitychange', silence); audio.dispose(); };
  }, [audio]);
  async function toggle() {
    if (starting) return;
    if (enabled) { audio.stop(); setEnabled(false); savePreference(soundKey, 'off'); setMessage(''); return; }
    setStarting(true);
    const ready = await audio.unlock();
    setStarting(false);
    if (ready) { setEnabled(true); savePreference(soundKey, 'on'); setMessage(''); }
    else setMessage('声音暂时无法开启，可以继续欣赏动画，或再次点击开启。');
  }
  function prepare() {
    if (enabled) void audio.unlock().then(ready => {
      if (!ready) { setEnabled(false); setMessage('浏览器暂未允许播放，请点击开启声音。'); }
    });
  }
  return { audio, enabled, starting, message, toggle, prepare };
}
type Sound = ReturnType<typeof useCollectionSound>;

export function CollectionSoundButton({ sound }: { sound: Sound }) {
  return <button type="button" className="collection-sound-button" aria-pressed={sound.enabled} disabled={sound.starting} onClick={() => void sound.toggle()}>
    {sound.enabled ? <Volume2 size={16}/> : <VolumeX size={16}/>}{sound.starting ? '正在开启声音…' : sound.enabled ? '声音已开启' : '开启声音'}
  </button>;
}

export function CollectionReveal({ session, sound, onInventory }: { session: RevealSession; sound: Sound; onInventory: () => void }) {
  const score = useMemo(() => revealScore(session.results), [session.results]);
  const reduceMotion = useRef(matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [beatIndex, setBeatIndex] = useState(() => reduceMotion.current || document.hidden ? score.length - 1 : 0);
  const [speed, setSpeed] = useState(() => preference(seenKey) && preference(speedKey) === '2' ? 2 : 1);
  const speedRef = useRef(speed), silentFinish = useRef(reduceMotion.current || document.hidden);
  const beat = score[beatIndex], done = beat.phase === 'complete';
  const theme = collectionThemes.find(theme => theme.id === session.theme);
  const current = session.results[Math.max(0, beat.revealed - 1)];
  const currentItem = current && collectibles.find(item => item.id === current.itemId);
  const currentRarity = current ? resultRarity(current) : 'common';
  const completed = collectionThemes.filter(theme => session.completedThemes.includes(theme.id));
  const newCount = session.results.filter(result => !result.duplicate).length;
  const refund = session.results.reduce((sum, result) => sum + result.refund, 0);
  const ten = session.results.length > 1;

  useEffect(() => {
    let elapsed = 0, previous = performance.now();
    const finish = () => { silentFinish.current = true; sound.audio.stop(); setBeatIndex(score.length - 1); };
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => { if (motion.matches) finish(); };
    const visibility = () => { if (document.hidden) finish(); };
    const timer = window.setInterval(() => {
      if (silentFinish.current) { window.clearInterval(timer); return; }
      const now = performance.now();
      elapsed += (now - previous) * speedRef.current; previous = now;
      const next = score.findIndex(event => event.at > elapsed);
      setBeatIndex(next < 0 ? score.length - 1 : Math.max(0, next - 1));
      if (next < 0) window.clearInterval(timer);
    }, 40);
    if (reduceMotion.current || document.hidden) { finish(); window.clearInterval(timer); }
    motion.addEventListener('change', changed);
    document.addEventListener('visibilitychange', visibility);
    return () => { window.clearInterval(timer); motion.removeEventListener('change', changed); document.removeEventListener('visibilitychange', visibility); sound.audio.stop(); };
  }, [score, sound.audio]);

  // Never replay skipped notes; each visible beat owns its own short musical phrase.
  useEffect(() => {
    if (!sound.enabled || silentFinish.current || document.hidden) return;
    if (beat.phase === 'gather') sound.audio.opening(session.theme);
    if (beat.phase === 'reveal') sound.audio.reveal(currentRarity, session.theme, speedRef.current);
    if (done && completed.length) sound.audio.completion(completed[0].id);
  }, [beatIndex, sound.enabled, sound.audio, session.theme, beat.phase, currentRarity, done, completed.length]);

  useEffect(() => { if (done) savePreference(seenKey, 'yes'); }, [done]);
  function revealAll() {
    silentFinish.current = true; sound.audio.stop(); setBeatIndex(score.length - 1);
  }
  function changeSpeed() {
    const next = speed === 1 ? 2 : 1;
    speedRef.current = next; setSpeed(next); savePreference(speedKey, String(next));
  }
  // A skipped/hidden/reduced-motion presentation must stay complete on later clock ticks.
  const phase = silentFinish.current ? 'complete' : beat.phase;
  const complete = phase === 'complete';
  const revealed = complete ? session.results.length : beat.revealed;
  const feedback = complete
    ? `已收入 ${session.results.length} 件收藏${newCount ? `，其中 ${newCount} 件首次获得` : ''}${refund ? `，重复收藏返还 ${refund} 萌芽币` : ''}。`
    : beat.phase === 'reveal' ? `${rarityLabels[currentRarity]} · ${currentItem?.name}。已揭晓 ${beat.revealed} / ${session.results.length} 件收藏。`
    : session.kind === 'box' ? '轻轻打开，看看这个世界送来的小小惊喜。' : '把一点期待，交给正在汇聚的星光。';

  return <div className={`collection-ritual ${ten ? 'is-ten' : 'is-single'} is-${phase}`} data-stage={phase} data-kind={session.kind}
    style={{ '--ritual-color': theme?.color || '#9b85ba', '--ritual-rate': speed } as CSSProperties}>
    <div className="ritual-toolbar"><CollectionSoundButton sound={sound}/>{!complete && <div>
      <button type="button" className="ritual-speed" aria-label="加速播放" aria-pressed={speed === 2} onClick={changeSpeed}><FastForward size={15}/>{speed}×</button>
      <button type="button" className="ritual-skip" onClick={revealAll}>{ten ? '全部揭晓' : '跳过动画'} <ArrowRight size={14}/></button>
    </div>}</div>
    {sound.message && <p className="ritual-sound-message" role="status">{sound.message}</p>}
    <div className="ritual-heading"><span className="eyebrow">{complete ? 'A LITTLE EFFORT, A LITTLE JOY' : theme?.name || 'LET YOUR LITTLE WISH BLOOM'}</span>
      <h3>{complete ? completed.length ? '一个小小世界，被你集齐了。' : newCount ? '新的喜欢，欢迎回家。' : '喜欢，又一次与你相遇。' : phase === 'reveal' ? '每一份喜欢，都值得珍藏。' : session.kind === 'box' ? '拆开一份小小的期待。' : '星光里，藏着你的惊喜。'}</h3>
      <p role="status" aria-live="polite" aria-atomic="true">{feedback}</p>
    </div>
    {!complete && phase !== 'reveal' && <div className="ritual-scene" data-rarity={phase === 'gather' ? undefined : currentRarity} aria-hidden="true">
      <div className="ritual-halo"/><div className="ritual-ring"/><div className="ritual-ring is-outer"/>
      <div className="ritual-particles">{Array.from({ length: 16 }, (_, index) => <i key={index} style={{ '--particle': index } as CSSProperties}/>)}</div>
      {session.kind === 'box' ? <div className="ritual-box"><div className="ritual-box-lid"><span>✧</span></div><div className="ritual-box-base"><Sparkles size={35}/></div><div className="ritual-box-light"/></div>
        : <div className="ritual-card"><div className="ritual-card-border"/><Sparkles size={48}/><span>一份小小的喜欢</span><i>✧</i></div>}
      <span className="ritual-scene-caption">{phase === 'gather' ? '期待，正在悄悄绽放' : phase === 'hint' ? '有一束光，为你亮起' : '惊喜即将揭晓'}</span>
    </div>}
    {ten && !complete && phase === 'reveal' && currentItem && <div key={beat.revealed} className="ritual-featured" data-rarity={currentRarity} aria-hidden="true">
      <img src={currentItem.image} alt="" width="120" height="120"/><div><small>{rarityLabels[currentRarity]}{current.guaranteed ? ' · 保底获得' : ''}</small><strong>{currentItem.name}</strong><span>{current.duplicate ? `返还 ${current.refund} 萌芽币` : '首次获得 · 为收藏添一份喜欢'}</span></div>
      {currentRarity === 'legendary' && <Sparkles size={24}/>}
    </div>}
    {(phase === 'reveal' || complete) && <div className="collection-results ritual-results" aria-label="本次获得的收藏">
      {session.results.map((result, index) => {
        const visible = index < revealed;
        const item = collectibles.find(item => item.id === result.itemId)!;
        return <article key={index} className={`${visible ? 'is-revealed' : 'is-unrevealed'} ${!complete && index === revealed - 1 ? 'is-spotlight' : ''}`}
          data-rarity={visible ? item.rarity : undefined} data-revealed={visible} aria-label={visible ? undefined : `第 ${index + 1} 份收藏，等待揭晓`}>
          {visible ? <><div className="ritual-result-art collection-item-art" data-rarity={item.rarity}>
            <img src={item.image} alt="" width="240" height="240"/>{!result.duplicate && <span className="ritual-new">首次获得</span>}
            {item.rarity === 'legendary' && <div className="ritual-legendary-sparks" aria-hidden="true">✧ <span>✦</span> ✧</div>}
          </div><small className="rarity-tag" data-rarity={item.rarity}>{rarityLabels[item.rarity]}{result.guaranteed ? ' · 保底获得' : ''}</small>
            <h3>{item.name}</h3><p>{result.duplicate ? `重复收藏 · 返还 ${result.refund} 萌芽币` : '新收藏，欢迎回家。'}</p></>
            : <div className="ritual-card-back" aria-hidden="true"><Sparkles size={24}/><span>{String(index + 1).padStart(2, '0')}</span></div>}
        </article>;
      })}
    </div>}
    {!complete && <div className="ritual-progress"><progress max={session.results.length} value={revealed} aria-label="收藏揭晓进度"/><span>{revealed} / {session.results.length}</span></div>}
    {complete && <>
      {completed.map(theme => <section className="ritual-completion" key={theme.id} style={{ '--ritual-color': theme.color } as CSSProperties} aria-label={`${theme.name}首次集齐`}>
        <div><Check size={19}/><strong>{theme.name} · 首次集齐</strong><span>从第一件喜欢，到一整个小世界。</span></div>
        <div className="ritual-complete-gallery">{collectibles.filter(item => item.theme === theme.id).map(item => <img key={item.id} src={item.image} alt={item.name} width="64" height="64"/>)}</div>
      </section>)}
      <div className={`ritual-companion ${completed.length ? 'is-celebrating' : ''}`}><SproutDressing compact/><p><small>小芽陪你收藏</small>{completed.length ? '一点点收集，也是一段认真走过的旅程。' : newCount ? '今天的小小积累，变成了可以珍藏的喜欢。' : '熟悉的喜欢带回了萌芽币，也留住了这次相遇。'}</p></div>
      <button className="primary collection-result-close" onClick={onInventory}>查看我的收藏 <ArrowRight size={15}/></button>
    </>}
  </div>;
}
