import { collectibles } from '../shared/achievements';
import { useCollections } from './CollectionsContext';
import { illustration } from './illustration-assets';

export function SproutDressing({ compact = false, thinking = false }: { compact?: boolean; thinking?: boolean }) {
  const { state } = useCollections();
  const get = (slot: 'hat' | 'companion' | 'background') => collectibles.find(i => i.id === state?.equipment[slot]);
  const hat = get('hat'), companion = get('companion'), background = get('background');
  return <span className={`sprout-dressing ${compact ? 'is-compact' : ''}`}>
    {background && <img className="sprout-background" src={background.image} alt=""/>}
    <img className="sprout-body" {...illustration('assistant', thinking ? 'xiaoya-thinking' : 'xiaoya-wave', compact ? '86px' : '240px')} alt={compact ? '' : '穿着你的专属装扮的小芽'}/>
    {hat && <img className="sprout-hat" data-item={hat.id} src={hat.image} alt={compact ? '' : hat.name}/>}
    {companion && <img className="sprout-companion" data-item={companion.id} src={companion.image} alt={compact ? '' : companion.name}/>}
  </span>;
}
