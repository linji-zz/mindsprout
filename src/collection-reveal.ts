import { collectibles, rarityOrder, type DrawResult, type Rarity, type ThemeId } from '../shared/achievements';

export interface RevealSession {
  kind: 'draw' | 'box';
  theme?: ThemeId;
  results: DrawResult[];
  completedThemes: ThemeId[];
}

export interface RevealBeat {
  at: number;
  phase: 'gather' | 'hint' | 'opening' | 'reveal' | 'complete';
  revealed: number;
}

export function resultRarity(result: DrawResult): Rarity {
  return collectibles.find(item => item.id === result.itemId)!.rarity;
}

/** A bounded ten-draw score gives exceptional items more time without ten separate waits. */
export function revealScore(results: DrawResult[]): RevealBeat[] {
  if (!results.length) return [{ at: 0, phase: 'complete', revealed: 0 }];
  const rank = rarityOrder.indexOf(resultRarity(results[0]));
  const singleReveal = [1700, 2800, 3100, 3500][rank];
  const firstReveal = results.length === 1 ? singleReveal : 1750;
  const beats: RevealBeat[] = [
    { at: 0, phase: 'gather', revealed: 0 },
    { at: firstReveal - 650, phase: 'hint', revealed: 0 },
    { at: firstReveal - 300, phase: 'opening', revealed: 0 },
  ];
  const weights = results.map(result => [1, 1.2, 2, 2.6][rarityOrder.indexOf(resultRarity(result))]);
  const total = weights.reduce((sum, value) => sum + value, 0);
  let elapsed = 0;
  results.forEach((_, index) => {
    beats.push({ at: Math.round(firstReveal + (results.length > 1 ? elapsed / total * 5000 : 0)), phase: 'reveal', revealed: index + 1 });
    elapsed += weights[index];
  });
  beats.push({ at: results.length === 1 ? [2500, 4000, 4400, 4800][rank] : 7600, phase: 'complete', revealed: results.length });
  return beats;
}
