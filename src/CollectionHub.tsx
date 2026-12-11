import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Coins, Gift, History, LoaderCircle, ShoppingBag, Sparkles, Trophy, X } from 'lucide-react';
import {
  collectibles, collectionThemes, collectionImage, achievementDefinitions, rarityLabels, rarityOrder, rarityWeights, slotLabels,
  type Collectible, type CollectionState, type CollectionActionResult, type EquipSlot, type ThemeId,
} from '../shared/achievements';
import { api, ApiError } from './api';
import { createOperationId } from './operation-id';
import { useCollections } from './CollectionsContext';
import { useAccount } from './AccountContext';
import { SproutDressing } from './SproutDressing';
import { CollectionReveal, CollectionSoundButton, useCollectionSound } from './CollectionReveal';
import type { RevealSession } from './collection-reveal';

type Tab = 'wall' | 'shop' | 'luck' | 'inventory';
type Command = { kind: 'coins' | 'mock' | 'draw' | 'box'; itemId?: string; count?: 1 | 10; theme?: ThemeId; confirmed?: true; requestId?: string };
const rarityCounts = Object.fromEntries(rarityOrder.map(rarity => [rarity, collectibles.filter(item => item.rarity === rarity).length]));
const tabs = [{ id: 'wall' as const, label: '成就墙', Icon: Trophy }, { id: 'shop' as const, label: '收藏商城', Icon: ShoppingBag }, { id: 'luck' as const, label: '抽卡与盲盒', Icon: Sparkles }, { id: 'inventory' as const, label: '我的收藏', Icon: Gift }];
function CollectionDialog({ title, onClose, busy, children, className = '' }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement; const dialog = ref.current; dialog?.showModal(); return () => { dialog?.close(); previous?.isConnected && previous.focus(); }; }, []);
  return <dialog ref={ref} className={`collection-dialog ${className}`} aria-labelledby="collection-dialog-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}><header><h2 id="collection-dialog-title">{title}</h2><button className="icon-button" disabled={busy} aria-label="关闭收藏弹窗" onClick={onClose}><X size={20}/></button></header>{children}</dialog>;
}
function ItemArt({ item, locked = false }: { item: Collectible; locked?: boolean }) {
  return <div className={`collection-item-art ${locked ? 'is-locked' : ''}`} data-rarity={item.rarity}><img src={item.image} alt="" loading="lazy" width="240" height="240"/>{locked && <span>尚未获得</span>}</div>;
}
function CoinAmount({ value }: { value: number }) { return <span className="coin-amount"><Coins size={15}/>{value.toLocaleString('zh-CN')}</span>; }

export function CollectionHub() {
  const { state, error: loadError, refresh, accept } = useCollections(), { user } = useAccount();
  const [tab, setTab] = useState<Tab>('wall'), [theme, setTheme] = useState('all'), [rarity, setRarity] = useState('all');
  const [selected, setSelected] = useState<Collectible>(), [mockConfirm, setMockConfirm] = useState(false), [results, setResults] = useState<RevealSession>();
  const sound = useCollectionSound();
  const [editingSlot, setEditingSlot] = useState<number>(), [history, setHistory] = useState(false), [pool, setPool] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [pending, setPending] = useState<Command>();
  const working = useRef(false);
  const owns = (id: string) => Boolean(state?.inventory.some(i => i.itemId === id));
  async function perform(command: Command) {
    if (working.current) return;
    if (pending && command.requestId !== pending.requestId) { setError('上次操作的结果尚未确认，请先点击“重试上次操作”。'); return; }
    working.current = true; setBusy(true); setError('');
    try {
      const request = { ...command, requestId: command.requestId || createOperationId() };
      if (command.kind === 'draw' || command.kind === 'box') sound.prepare();
      setPending(request);
      const response = await api<CollectionActionResult>('/api/collections/actions', request);
      accept(response.state); setPending(undefined); setSelected(undefined); setMockConfirm(false);
      if ((command.kind === 'draw' || command.kind === 'box') && response.results?.length) {
        const completedThemes = collectionThemes.filter(theme => {
          const items = collectibles.filter(item => item.theme === theme.id);
          return !items.every(item => state?.inventory.some(owned => owned.itemId === item.id))
            && items.every(item => response.state.inventory.some(owned => owned.itemId === item.id));
        }).map(theme => theme.id);
        setResults({ kind: command.kind, theme: command.theme, results: response.results, completedThemes });
      }
      else setNotice(`「${collectibles.find(i => i.id === command.itemId)?.name}」已收入收藏${command.kind === 'mock' ? '，本次为模拟购买，未扣款' : ''}。`);
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status < 500) { setPending(undefined); void refresh(); }
    } finally { working.current = false; setBusy(false); }
  }
  async function mutate(url: string, body: unknown, success: string) {
    if (working.current || pending) return;
    working.current = true; setBusy(true); setError('');
    try { accept(await api<CollectionState>(url, body)); setNotice(success); setEditingSlot(undefined); }
    catch (e) { setError((e as Error).message); }
    finally { working.current = false; setBusy(false); }
  }
  function openItem(item: Collectible) { setSelected(item); setMockConfirm(false); setError(''); }
  function chooseShowcase(key: string | null) {
    if (!state || editingSlot === undefined) return;
    const slots = state.showcase.map(id => key && id === key ? null : id); slots[editingSlot] = key;
    void mutate('/api/collections/showcase', { slots }, '成就墙已保存。');
  }
  function showcaseArt(key: string) {
    const badge = key.startsWith('badge:') ? achievementDefinitions.find(b => b.id === key.slice(6)) : undefined;
    const item = collectibles.find(i => i.id === key);
    return { name: badge?.name || item?.name || '收藏', image: badge?.image || item?.image, rarity: item?.rarity || 'achievement' };
  }
  const locked = busy || Boolean(pending);
  if (!state) return <section className="collection-loading">{loadError ? <><p role="alert">{loadError}</p><button className="primary" onClick={() => void refresh()}>重新加载收藏</button></> : <><LoaderCircle className="spin"/><p>正在打开你的收藏小屋…</p></>}</section>;
  const visible = collectibles.filter(i => (theme === 'all' || i.theme === theme) && (rarity === 'all' || i.rarity === rarity));
  return <section className="collection-hub">
    <header className="collection-heading"><div><span className="eyebrow">EVERY LITTLE EFFORT BLOOMS</span><h1>成就与收藏<span>让成长，有迹可循。</span></h1><p>认真学习，也记得奖励那个慢慢进步的自己。</p></div><button className="collection-wallet" onClick={() => setHistory(true)} aria-label={`萌芽币余额 ${state.balance}，查看收支与订单`}><span><Coins size={19}/>我的萌芽币</span><strong>{state.balance.toLocaleString('zh-CN')}</strong><small>今日学习奖励 {state.dailyEarned} / {state.dailyLimit} <History size={13}/></small></button></header>
    {user?.guestExpiresAt && <p className="collection-guest-note">你正在使用访客账号。萌芽币、收藏品及模拟订单将在 {new Date(user.guestExpiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} 随账号清除，不能迁移到正式账号。所有人民币购买均为模拟，不会扣款。</p>}
    <nav className="collection-tabs" aria-label="成就与收藏栏目">{tabs.map(({ id, label, Icon }) => <button key={id} aria-current={tab === id ? 'page' : undefined} className={tab === id ? 'active' : ''} onClick={() => { setTab(id); setNotice(''); }}><Icon size={17}/>{label}</button>)}</nav>
    {(error || loadError) && <div className="collection-message is-error" role="alert">{error || loadError}</div>}
    {pending && !busy && <div className="collection-message">操作结果尚未确认。重试会沿用同一操作编号，不会重复扣币。<button onClick={() => void perform(pending)}>重试上次操作</button></div>}
    {notice && <div className="collection-message" role="status">{notice}<button aria-label="关闭收藏提示" onClick={() => setNotice('')}>×</button></div>}
    {tab === 'wall' && <>
      <section className="collection-wall-intro"><div><span className="eyebrow">MY LITTLE GALLERY</span><h2>每一步，都值得珍藏。</h2><p>这里收藏你的努力，也展示你喜欢的世界。<br/>点击展示位，放上一枚徽章或一件小小宝藏。</p><div className="collection-wall-counts"><span><b>{state.achievements.length}</b> / {achievementDefinitions.length} 学习成就</span><span><b>{state.inventory.length}</b> / {collectibles.length} 收藏品</span></div></div><SproutDressing/></section>
      <div className="collection-showcase" aria-label="六格精选展示">{state.showcase.map((key, index) => { const art = key ? showcaseArt(key) : undefined; return <button key={index} disabled={locked} className={key ? 'is-filled' : ''} onClick={() => setEditingSlot(index)} aria-label={`编辑第 ${index + 1} 个展示位${art ? `：${art.name}` : '：空位'}`}><span className="showcase-number">0{index + 1}</span>{art ? <><img src={art.image} alt=""/><strong>{art.name}</strong></> : <><span className="showcase-plus">＋</span><span>放一份喜欢</span></>}</button>; })}</div>
      <div className="collection-section-title"><h2>学习的印记</h2><span>只由学习解锁，每份奖励仅领取一次</span></div>
      <div className="achievement-grid">{achievementDefinitions.map(b => { const earned = state.achievements.find(a => a.id === b.id), progress = Math.min(state.metrics[b.metric], b.target); return <article key={b.id} className={`achievement-card ${earned ? 'is-earned' : ''}`}><div className="achievement-medal"><img src={b.image} alt="" loading="lazy"/><span>{b.target}</span></div><div><h3>{b.name}{earned && <Check size={14}/>}</h3><p>{b.description}</p><progress value={progress} max={b.target} aria-label={`${b.name}进度`}/><small>{earned ? `已解锁 · ${new Date(earned.unlockedAt).toLocaleDateString('zh-CN')}` : `${progress} / ${b.target}`}<CoinAmount value={b.reward}/></small></div></article>; })}</div>
      <div className="collection-section-title"><h2>收藏图鉴</h2><span>{collectibles.length} 件小物，{collectionThemes.length} 个温柔的世界</span></div><div className="collection-grid is-album">{collectibles.map(item => <button className="collection-card" key={item.id} onClick={() => openItem(item)}><ItemArt item={item} locked={!owns(item.id)}/><div className="collection-card-copy"><small>{collectionThemes.find(t => t.id === item.theme)?.name} · {rarityLabels[item.rarity]}</small><h3>{item.name}</h3><span>{owns(item.id) ? '已收入收藏' : `${item.price} 萌芽币 / 抽卡 / 主题盲盒`}</span></div></button>)}</div>
    </>}
    {tab === 'shop' && <>
      <div className="collection-shop-banner"><span>一点积累，一点喜欢。</span><p>全部收藏品都能通过学习免费获得。稀有及以上也可指定模拟购买，无需等待。</p></div>
      <div className="collection-filters"><label>主题<select value={theme} onChange={e => setTheme(e.target.value)}><option value="all">全部主题</option>{collectionThemes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label><label>稀有度<select value={rarity} onChange={e => setRarity(e.target.value)}><option value="all">全部稀有度</option>{rarityOrder.map(r => <option key={r} value={r}>{rarityLabels[r]}</option>)}</select></label><span>{visible.length} 件收藏品</span></div>
      <div className="collection-grid">{visible.map(item => <article key={item.id} className="collection-card" data-rarity={item.rarity}><button className="collection-card-open" onClick={() => openItem(item)} aria-label={`查看${item.name}`}><ItemArt item={item}/><div className="collection-card-copy"><small>{collectionThemes.find(t => t.id === item.theme)?.name}<span className="rarity-tag" data-rarity={item.rarity}>{rarityLabels[item.rarity]}</span></small><h3>{item.name}</h3><p>{item.description}</p><span>{slotLabels[item.slot]}</span></div></button><div className="collection-card-footer"><CoinAmount value={item.price}/><button disabled={locked || owns(item.id)} onClick={() => openItem(item)}>{owns(item.id) ? <><Check size={13}/>已拥有</> : <>去兑换 <ArrowRight size={13}/></>}</button></div>{item.cashPrice && <small className="collection-cash-note">或 ¥{item.cashPrice} 指定模拟购买 · 不扣款</small>}</article>)}</div>
    </>}
    {tab === 'luck' && <>
      <div className="collection-sound-preference"><span><Sparkles size={15}/>给小小的期待，加一点仪式感。</span><CollectionSoundButton sound={sound}/>{sound.message && <p role="status">{sound.message}</p>}{busy && (pending?.kind === 'draw' || pending?.kind === 'box') && <p role="status">正在为你打开这份惊喜…</p>}</div>
      <section className="collection-draw"><div><span className="eyebrow">A LITTLE SURPRISE</span><h2>下一份惊喜，<br/>会是什么模样？</h2><p>综合奖池包含全部 {collectibles.length} 件收藏品。<br/>只消耗学习获得的萌芽币。</p><div className="collection-pity"><span>距史诗及以上保底 <b>{10 - state.pity.epic}</b> 抽</span><span>距传说保底 <b>{50 - state.pity.legendary}</b> 抽</span></div><div className="collection-draw-actions"><button className="primary" disabled={locked || state.balance < 100} onClick={() => void perform({ kind: 'draw', count: 1 })}>抽一次 <CoinAmount value={100}/></button><button disabled={locked || state.balance < 1000} onClick={() => void perform({ kind: 'draw', count: 10 })}>抽十次 <CoinAmount value={1000}/></button></div><button className="text-button" onClick={() => setPool(true)}>查看完整奖池与概率 <ArrowRight size={13}/></button></div><div className="collection-draw-art"><span className="draw-orbit"/><img src={collectionImage('space-treasure')} alt={collectibles.find(item => item.id === 'space-treasure')!.name}/><Sparkles className="draw-spark" size={28}/></div></section>
      <div className="collection-probabilities">{rarityOrder.map(r => <span key={r} data-rarity={r}><i/>{rarityLabels[r]} <b>{rarityWeights[r]}%</b></span>)}</div><p className="collection-rules-note">以上为基础概率。第 10 抽保底时：史诗 90%、传说 10%；第 50 抽保底时：传说 100%。提前抽中会重置对应计数，传说同时重置两项计数。进度永久保留；重复收藏返还商城币价的 20%。</p>
      <div className="collection-section-title"><h2>主题盲盒</h2><span>每次都是未拥有的新收藏</span></div><div className="collection-box-grid">{collectionThemes.map(t => { const themeItems = collectibles.filter(i => i.theme === t.id), remaining = themeItems.filter(i => !owns(i.id)), weight = remaining.reduce((sum, i) => sum + rarityWeights[i.rarity], 0); return <article key={t.id} className="collection-box" style={{ '--box-color': t.color } as React.CSSProperties}><div className="collection-box-art"><img src={themeItems.find(i => i.slot === 'background')!.image} alt=""/><img src={themeItems.find(i => i.slot === 'display')!.image} alt=""/></div><h3>{t.name}</h3><p>{t.description}</p><span>已收集 {themeItems.length - remaining.length} / {themeItems.length}</span><div className="collection-box-odds">{remaining.length ? remaining.map(i => <span key={i.id}>{i.name}<b>{(rarityWeights[i.rarity] / weight * 100).toFixed(2)}%</b></span>) : <strong><Check size={15}/>这个世界，已经完整收藏。</strong>}</div><button className="primary" disabled={locked || !remaining.length || state.balance < 400} onClick={() => void perform({ kind: 'box', theme: t.id })}>{remaining.length ? <>开启盲盒 <CoinAmount value={400}/></> : '已集齐'}</button></article>; })}</div><p className="collection-rules-note">盲盒排除已拥有物品后，按剩余物品基础权重重新计算概率；开启前显示当前实际概率。盲盒不累计或重置抽卡保底。</p>
    </>}
    {tab === 'inventory' && <>
      <section className="collection-wardrobe"><SproutDressing/><div><span className="eyebrow">DRESS YOUR LITTLE SPROUT</span><h2>今天的小芽，也很特别。</h2><p>每个槽位可装备一件，装扮会同步到首页和悬浮小芽。</p>{(['hat', 'companion', 'background'] as const).map(slot => <div className="collection-equip-slot" key={slot}><span>{slotLabels[slot]}</span><strong>{collectibles.find(i => i.id === state.equipment[slot])?.name || '还没有装备'}</strong><button disabled={locked || !state.equipment[slot]} onClick={() => void mutate('/api/collections/equipment', { slot, itemId: null }, '已卸下装扮。')}>卸下</button></div>)}</div></section>
      <div className="collection-section-title"><h2>我的小小珍藏</h2><span>{state.inventory.length} / {collectibles.length} 件</span></div>{!state.inventory.length ? <div className="collection-empty"><Gift size={32}/><h3>第一份喜欢，正在路上。</h3><p>完成首次练习可获得 100 萌芽币成就奖励，再加日常奖励，就能带回第一件收藏。</p><button className="primary" onClick={() => setTab('shop')}>看看想收藏什么 <ArrowRight size={15}/></button></div> : <div className="collection-grid">{collectibles.filter(i => owns(i.id)).map(item => <article className="collection-card" key={item.id}><button className="collection-card-open" onClick={() => openItem(item)}><ItemArt item={item}/><div className="collection-card-copy"><small>{rarityLabels[item.rarity]} · {slotLabels[item.slot]}</small><h3>{item.name}</h3></div></button><div className="collection-card-footer">{item.slot === 'display' ? <span>在成就墙精选展示位中选择展示</span> : <button disabled={locked} className={state.equipment[item.slot as EquipSlot] === item.id ? 'is-equipped' : ''} onClick={() => void mutate('/api/collections/equipment', { slot: item.slot, itemId: state.equipment[item.slot as EquipSlot] === item.id ? null : item.id }, state.equipment[item.slot as EquipSlot] === item.id ? '已卸下装扮。' : `小芽戴上了${item.name}。`)}>{state.equipment[item.slot as EquipSlot] === item.id ? '已装备 · 点击卸下' : '装扮小芽'}</button>}</div></article>)}</div>}
    </>}
    <details className="collection-earning-guide"><summary>如何获得萌芽币？</summary><p>完成一组练习或复习 +20；每日首次完成额外 +10；首次标记知识点已学 +5（每天最多两个）；解决一道错题 +30。日常合计每天最多 100，按北京时间零点刷新，成就奖励另计。萌芽币永久有效，不支持充值、转赠或提现。</p><p>学习徽章只由学习条件解锁。所有收藏品都可通过学习免费获得；人民币购买为指定物品的模拟购买，不会扣款，也不售卖随机抽取次数。历史记录只补认成就与一次性成就奖励，不补发日常币。已经获得的奖励不因删除学习记录而撤回。</p></details>
    {selected && <CollectionDialog title={mockConfirm ? '确认模拟购买' : selected.name} busy={busy} onClose={() => { setSelected(undefined); setMockConfirm(false); }}><div className="collection-detail"><ItemArt item={selected}/><span className="rarity-tag" data-rarity={selected.rarity}>{rarityLabels[selected.rarity]} · {slotLabels[selected.slot]}</span><p>{selected.description}</p><p>永久收藏 · {collectionThemes.find(t => t.id === selected.theme)?.name}</p>{error && <p className="collection-message is-error" role="alert">{error}</p>}{mockConfirm ? <><p className="collection-mock-warning">本次为模拟购买，不会扣款。确认后直接获得「{selected.name}」，并保存 ¥{selected.cashPrice} 的模拟订单。</p><button className="primary" disabled={locked} onClick={() => void perform({ kind: 'mock', itemId: selected.id, confirmed: true })}>{busy ? '正在保存…' : `确认模拟购买 ¥${selected.cashPrice}`}</button><button disabled={busy} onClick={() => setMockConfirm(false)}>返回商品详情</button></> : owns(selected.id) ? <p className="collection-owned"><Check size={16}/>已经收入你的收藏，可在“我的收藏”装扮或在成就墙展示。</p> : <><button className="primary" disabled={locked || state.balance < selected.price} onClick={() => void perform({ kind: 'coins', itemId: selected.id })}>用 <CoinAmount value={selected.price}/> 萌芽币兑换</button>{state.balance < selected.price && <small>还差 {selected.price - state.balance} 萌芽币，继续学习就能慢慢攒到。</small>}{selected.cashPrice && <button disabled={locked} onClick={() => setMockConfirm(true)}>¥{selected.cashPrice} 模拟购买指定物品 · 不扣款</button>}<small>也可通过综合抽卡或对应主题盲盒获得。</small></>}</div></CollectionDialog>}
    {results && <CollectionDialog title="把这份惊喜，收入收藏。" className="collection-reveal-dialog" onClose={() => setResults(undefined)}><CollectionReveal session={results} sound={sound} onInventory={() => { setResults(undefined); setTab('inventory'); }}/></CollectionDialog>}
    {editingSlot !== undefined && <CollectionDialog title={`布置第 ${editingSlot + 1} 个展示位`} busy={busy} onClose={() => setEditingSlot(undefined)}><p>选择一件已获得的收藏或学习徽章。已在其他格展示的物品会移动到此处。</p><div className="collection-showcase-options">{[...state.inventory.map(i => i.itemId), ...state.achievements.map(b => `badge:${b.id}`)].map(key => { const art = showcaseArt(key); return <button disabled={locked} key={key} onClick={() => chooseShowcase(key)}><img src={art.image} alt=""/><span>{art.name}</span></button>; })}</div>{!state.inventory.length && !state.achievements.length && <p>还没有可以展示的物品。完成首次练习，获得第一枚徽章吧。</p>}<button disabled={locked || !state.showcase[editingSlot]} onClick={() => chooseShowcase(null)}>清空这个展示位</button></CollectionDialog>}
    {history && <CollectionDialog title="萌芽币收支与订单" onClose={() => setHistory(false)}><h3>最近 40 笔收支</h3><div className="collection-history">{state.transactions.length ? state.transactions.map(t => <div key={t.id}><span>{t.label}<small>{new Date(t.createdAt).toLocaleString('zh-CN')}</small></span><b className={t.amount > 0 ? 'positive' : ''}>{t.amount > 0 ? '+' : ''}{t.amount}</b></div>) : <p>完成学习后，第一笔收获会记在这里。</p>}</div><h3>最近 40 笔收藏订单</h3><div className="collection-history">{state.orders.length ? state.orders.map(o => <div key={o.id}><span>{o.kind === 'mock' ? '模拟购买 · 未扣款' : o.kind === 'draw' ? '综合抽卡' : o.kind === 'box' ? '主题盲盒' : '萌芽币兑换'}<small>{o.itemIds.map(id => collectibles.find(i => i.id === id)?.name).join('、')}<br/>{new Date(o.createdAt).toLocaleString('zh-CN')}</small></span><b>{o.kind === 'mock' ? `¥${o.cost / 100}` : `${o.cost} 币`}</b></div>) : <p>还没有收藏订单。</p>}</div></CollectionDialog>}
    {pool && <CollectionDialog title="综合奖池与抽取规则" onClose={() => setPool(false)}><p>先按稀有度抽取，再从该稀有度的全部物品中等概率选择。下表为无保底时每件物品的概率。</p><div className="collection-pool">{collectibles.map(i => <div key={i.id}><img src={i.image} alt=""/><span>{i.name}<small>{rarityLabels[i.rarity]}</small></span><b>{(rarityWeights[i.rarity] / rarityCounts[i.rarity]).toFixed(2)}%</b></div>)}</div><p>连续 9 抽未获史诗及以上，下一抽史诗 90%、传说 10%；连续 49 抽未获传说，下一抽必得传说。传说保底优先。同稀有度内物品仍等概率。十连按顺序逐次计算保底、库存与重复返币。</p></CollectionDialog>}
  </section>;
}
