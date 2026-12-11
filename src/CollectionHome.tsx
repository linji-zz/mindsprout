import { ArrowUpRight, Coins, Trophy } from 'lucide-react';
import { useCollections } from './CollectionsContext';
import { SproutDressing } from './SproutDressing';

export function CollectionHome({ onOpen, disabled }: { onOpen: () => void; disabled?: boolean }) {
  const { state, error, refresh } = useCollections();
  return <section className="collection-home"><div className="collection-home-mascot"><SproutDressing/></div><div className="collection-home-copy"><span className="eyebrow">让每一份努力，都有小小回响</span><h2>和小芽，一起慢慢长大。</h2><p>学一点新知，攒一点萌芽币。把喜欢的小物带回家，珍藏每一次成长。</p><div className="collection-home-numbers"><span><Coins size={16}/><b>{state?.balance ?? '—'}</b> 萌芽币</span><span><Trophy size={16}/><b>{state?.achievements.length ?? '—'}</b> 项学习成就</span></div><button className="primary" disabled={disabled} onClick={onOpen}>逛逛成就与收藏 <ArrowUpRight size={16}/></button>{error && <button className="text-button" onClick={() => void refresh()}>收藏加载失败，点击重试</button>}</div></section>;
}
