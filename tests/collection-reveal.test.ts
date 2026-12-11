import assert from 'node:assert/strict';
import test from 'node:test';
import { collectibles, rarityOrder, type DrawResult } from '../shared/achievements.ts';
import { revealScore } from '../src/collection-reveal.ts';

const results: DrawResult[] = rarityOrder.map(rarity => ({ itemId: collectibles.find(item => item.rarity === rarity)!.id, duplicate: false, refund: 0 }));

test('单抽在约定时长内完成，保持汇聚、提示、开启、揭晓顺序', () => {
  for (const [index, result] of results.entries()) {
    const beats = revealScore([result]);
    assert.deepEqual(beats.map(beat => beat.phase), ['gather', 'hint', 'opening', 'reveal', 'complete']);
    const duration = beats.at(-1)!.at;
    assert.ok(index === 0 ? duration >= 2000 && duration <= 3000 : duration >= 4000 && duration <= 5000);
    assert.ok(beats.every((beat, i) => i === 0 || beat.at > beats[i - 1].at));
    assert.ok(beats.slice(0, 3).every(beat => beat.revealed === 0));
    assert.equal(beats.at(-1)!.revealed, 1);
  }
});

test('十连即使全是传说也在八秒内完成，并保留全部结果原有顺序', () => {
  for (const batch of [Array(10).fill(results[0]), Array(10).fill(results[3]), Array.from({ length: 10 }, (_, i) => results[i % 4])]) {
    const original = structuredClone(batch);
    const beats = revealScore(batch);
    assert.ok(beats.at(-1)!.at >= 6000 && beats.at(-1)!.at <= 8000);
    assert.deepEqual(beats.filter(beat => beat.phase === 'reveal').map(beat => beat.revealed), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.ok(beats.every((beat, i) => i === 0 || beat.at > beats[i - 1].at));
    assert.deepEqual(batch, original);
  }
});

test('十连为史诗和传说保留更长的欣赏时间', () => {
  const batch = [results[0], results[2], results[0], results[3], ...Array(6).fill(results[0])];
  const beats = revealScore(batch).filter(beat => beat.phase === 'reveal');
  const dwell = (index: number) => beats[index + 1].at - beats[index].at;
  assert.ok(dwell(1) > dwell(0));
  assert.ok(dwell(3) > dwell(1));
});
