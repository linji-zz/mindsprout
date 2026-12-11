import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LearningStore } from '../server/store.ts';
import { createApp } from '../server/app.ts';
import { AchievementService, rewardDay } from '../server/achievements.ts';
import { collectibles, collectionThemes, rarityOrder } from '../shared/achievements.ts';
import type { Feedback, PrivateQuestion, Trace } from '../shared/types.ts';

const question: PrivateQuestion = { type: 'single', topic: '蛋白质', prompt: '下列哪一项是正确答案？', options: { A: '甲', B: '乙', C: '丙', D: '丁' }, answer: 'A', rubric: ['选对'], explanation: '教材解释', citations: [{ sourceId: 'test', quote: '用于验证整组完成后的学习奖励。' }] };
const feedback = (verdict: Feedback['verdict'] = 'correct'): Feedback => ({ kind: 'feedback', verdict, score: verdict === 'correct' ? 1 : 0, blocks: [], possibleCause: '', followUp: '', nextPractice: '' });
const trace: Trace = { skill: 'self-test', tools: [], evidenceIds: [], durationMs: 0 };
function fixture() {
  const store = new LearningStore(':memory:');
  for (const id of ['alice', 'bob']) store.db.prepare('INSERT INTO account_users(id,username,display_name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)').run(id, id, id, 'fixture', 'user', '2026-10-01T00:00:00Z');
  let time = new Date('2026-10-30T04:00:00Z'), random = (_max: number) => 0;
  const rewards = new AchievementService(store, () => time, max => random(max));
  const as = <T>(work: () => T, user = 'alice') => store.runAsUser(user, work);
  function quiz(count = 1, kind = 'practice', verdict: Feedback['verdict'] = 'correct') {
    const session = store.createSession('蛋白质', 'self-test'), id = store.createQuiz(session.id, '奖励测试', Array.from({ length: count }, () => question));
    if (kind === 'review') store.db.prepare('INSERT INTO study_documents VALUES(?,?,?,?,?)').run('alice', 'runs', randomUUID(), JSON.stringify({ id: randomUUID(), quizId: id, kind: 'review', completedAt: time.toISOString() }), time.toISOString());
    const questions = store.quizzes(session.id)[0].questions;
    for (const q of questions) {
      store.beginAttempt(q.id, 'A');
      store.db.prepare("UPDATE attempts SET status='graded',feedback=?,created_at=? WHERE question_id=?").run(JSON.stringify(feedback(verdict)), time.toISOString(), q.id);
    }
    return { id, sessionId: session.id, questions };
  }
  return { store, rewards, as, quiz, fund(amount = 10000) { rewards.initialize(); store.db.prepare('UPDATE collection_profiles SET balance=? WHERE user_id=?').run(amount, store.currentUserId!); }, advance(date: string) { time = new Date(date); }, random(fn: (max: number) => number) { random = fn; }, close() { store.close(); } };
}

test('整组评分完成才奖励；待确认不发币；首次成就和每日额外奖励幂等', () => {
  const f = fixture(); try { f.as(() => {
    f.rewards.initialize(); const quiz = f.quiz(2, 'practice', 'uncertain');
    f.rewards.quizCompleted(quiz.id); assert.equal(f.rewards.state().balance, 0);
    f.store.db.prepare("UPDATE attempts SET feedback=? WHERE question_id=?").run(JSON.stringify(feedback()), quiz.questions[0].id);
    f.rewards.quizCompleted(quiz.id); assert.equal(f.rewards.state().balance, 0);
    f.store.db.prepare("UPDATE attempts SET feedback=? WHERE question_id=?").run(JSON.stringify(feedback('incorrect')), quiz.questions[1].id);
    f.rewards.quizCompleted(quiz.id); const state = f.rewards.state();
    assert.equal(state.balance, 130); assert.equal(state.dailyEarned, 30); assert.equal(state.metrics.practice, 1); assert.equal(state.metrics.days, 1);
    f.rewards.quizCompleted(quiz.id); assert.deepEqual(f.rewards.state(), state);
  }); } finally { f.close(); }
});

test('生产评分入口自动发奖，不需要前端领取', () => {
  const f = fixture(); try { f.as(() => {
    const session = f.store.createSession('蛋白质', 'self-test'); f.store.createQuiz(session.id, '练习', [question, question]);
    const qs = f.store.quizzes(session.id)[0].questions;
    f.store.beginAttempt(qs[0].id, 'A'); f.store.completeAttempt(qs[0].id, feedback(), [], trace);
    assert.equal(f.store.achievements.state().balance, 0);
    f.store.beginAttempt(qs[1].id, 'A'); f.store.completeAttempt(qs[1].id, feedback(), [], trace);
    assert.equal(f.store.achievements.state().balance, 130);
    f.store.completeAttempt(qs[1].id, feedback(), [], trace); assert.equal(f.store.achievements.state().balance, 130);
  }); } finally { f.close(); }
});

test('奖励写入失败时整次评分回滚，重试后正常发奖且不丢失奖励', () => {
  const f = fixture(); try { f.as(() => {
    const session = f.store.createSession('蛋白质', 'self-test'); f.store.createQuiz(session.id, '事务练习', [question]);
    const id = f.store.quizzes(session.id)[0].questions[0].id;
    f.store.beginAttempt(id, 'A'); f.store.achievements.initialize();
    f.store.db.exec("CREATE TRIGGER fail_reward BEFORE INSERT ON collection_ledger BEGIN SELECT RAISE(ABORT, 'fixture reward failure'); END");
    assert.throws(() => f.store.completeAttempt(id, feedback(), [], trace), /fixture reward failure/);
    assert.equal(f.store.attempt(id)!.status, 'grading'); assert.equal(f.store.achievements.state().metrics.practice, 0);
    assert.equal(f.store.achievements.state().balance, 0);
    f.store.db.exec('DROP TRIGGER fail_reward'); f.store.completeAttempt(id, feedback(), [], trace);
    assert.equal(f.store.attempt(id)!.status, 'graded'); assert.equal(f.store.achievements.state().balance, 130);
  }); } finally { f.close(); }
});

test('每日100上限、知识点每日两个、北京时间换日和成就奖励独立计算', () => {
  const f = fixture(); try { f.as(() => {
    f.rewards.initialize();
    for (let i = 0; i < 4; i++) f.rewards.topicCompleted(`topic-${i}`);
    assert.equal(f.rewards.state().balance, 10);
    for (let i = 0; i < 6; i++) f.rewards.quizCompleted(f.quiz().id);
    assert.equal(f.rewards.state().dailyEarned, 100); assert.equal(f.rewards.state().balance, 200);
    f.advance('2026-10-30T15:59:59Z'); assert.equal(f.rewards.state().day, '2026-10-30');
    f.advance('2026-10-30T16:00:00Z'); assert.equal(f.rewards.state().day, '2026-10-31'); assert.equal(f.rewards.state().dailyEarned, 0);
    f.rewards.quizCompleted(f.quiz().id); assert.equal(f.rewards.state().dailyEarned, 30); assert.equal(f.rewards.state().metrics.days, 2);
    f.rewards.topicCompleted('topic-0'); assert.equal(f.rewards.state().dailyEarned, 30);
  }); assert.equal(rewardDay(new Date('2026-10-30T16:00:00Z')), '2026-10-31'); } finally { f.close(); }
});

test('历史只补成就；历史知识点不占上线后的每日奖励次数；删除会话保留已发成就', () => {
  const f = fixture(); try { f.as(() => {
    const old = f.quiz();
    f.store.db.prepare('INSERT INTO study_documents VALUES(?,?,?,?,?)').run('alice', 'learned', 'old-topic', JSON.stringify({ id: 'old-topic', completedAt: '2026-10-30T01:00:00Z' }), '2026-10-30T01:00:00Z');
    const state = f.rewards.state(); assert.equal(state.balance, 100); assert.equal(state.dailyEarned, 0);
    f.rewards.topicCompleted('new-topic-1'); f.rewards.topicCompleted('new-topic-2'); assert.equal(f.rewards.state().dailyEarned, 10);
    f.store.deleteSessions([old.sessionId]); assert.equal(f.rewards.state().metrics.practice, 1); assert.equal(f.rewards.state().balance, 110);
  }); } finally { f.close(); }
});

test('兑换、模拟购买按账号隔离；操作重试不重复扣币；余额与价格均由服务器决定', () => {
  const f = fixture(); try { f.as(() => {
    f.fund(100); const request = { kind: 'coins', itemId: 'forest-hat', requestId: randomUUID() };
    const result = f.rewards.action(request); assert.equal(result.state.balance, 0); assert.equal(result.state.inventory.length, 1);
    assert.equal(f.rewards.action(request).state.balance, 0); assert.equal(f.rewards.state().orders.length, 1);
    assert.throws(() => f.rewards.action({ ...request, itemId: 'space-hat' }), /编号/);
    assert.throws(() => f.rewards.action({ ...request, requestId: randomUUID() }), /已经拥有/);
    assert.throws(() => f.rewards.action({ kind: 'coins', itemId: 'space-hat', requestId: randomUUID() }), /不足/);
    const paid = f.rewards.action({ kind: 'mock', itemId: 'forest-treasure', confirmed: true, requestId: randomUUID() });
    assert.equal(paid.state.balance, 0); assert.equal(paid.state.achievements.length, 0); assert.equal(paid.state.orders[0].cost, 1500);
    assert.throws(() => f.rewards.action({ kind: 'mock', itemId: 'space-companion', requestId: randomUUID() }));
    assert.throws(() => f.rewards.action({ kind: 'coins', itemId: 'ocean-hat', price: 0, requestId: randomUUID() }));
  }); f.as(() => { assert.equal(f.rewards.state().balance, 0); assert.equal(f.rewards.state().inventory.length, 0); }, 'bob'); } finally { f.close(); }
});

test('十连逐次计算重复返币和第十抽保底；重试不再次抽取', () => {
  const f = fixture(); try { f.as(() => {
    f.fund(1000); const request = { kind: 'draw', count: 10, requestId: randomUUID() };
    const result = f.rewards.action(request);
    assert.equal(result.results!.length, 10); assert.equal(result.results![9].itemId, 'forest-background'); assert.equal(result.results![9].guaranteed, 'epic');
    assert.equal(result.results!.filter(r => r.duplicate).length, 8); assert.equal(result.state.balance, 160); assert.equal(result.state.inventory.length, 2);
    assert.deepEqual(result.state.pity, { epic: 0, legendary: 10 });
    assert.deepEqual(f.rewards.action(request).results, result.results); assert.equal(f.rewards.state().balance, 160);
  }); } finally { f.close(); }
});

test('传说保底优先并重置两项计数；提前抽中会重置；非抽卡购买不改变保底', () => {
  const f = fixture(); try { f.as(() => {
    f.fund(); f.store.db.prepare('UPDATE collection_profiles SET epic=9,legendary=49 WHERE user_id=?').run('alice');
    const result = f.rewards.action({ kind: 'draw', count: 1, requestId: randomUUID() });
    assert.equal(result.results![0].itemId, 'forest-treasure'); assert.equal(result.results![0].guaranteed, 'legendary'); assert.deepEqual(result.state.pity, { epic: 0, legendary: 0 });
    f.random(max => max === 100 ? 99 : 0); const natural = f.rewards.action({ kind: 'draw', count: 1, requestId: randomUUID() });
    assert.equal(natural.results![0].duplicate, true); assert.equal(natural.results![0].refund, 300); assert.deepEqual(natural.state.pity, { epic: 0, legendary: 0 });
    f.rewards.action({ kind: 'coins', itemId: 'space-hat', requestId: randomUUID() }); assert.deepEqual(f.rewards.state().pity, { epic: 0, legendary: 0 });
  }); } finally { f.close(); }
});

test('主题盲盒不重复，集齐后的失败完整回滚，不影响综合抽卡保底', () => {
  const f = fixture(); try { f.as(() => {
    f.fund(2000);
    const ids = Array.from({ length: 4 }, () => f.rewards.action({ kind: 'box', theme: 'forest', requestId: randomUUID() }).results![0].itemId);
    assert.equal(new Set(ids).size, 4); assert.ok(ids.every(id => id.startsWith('forest-'))); assert.equal(f.rewards.state().balance, 400);
    const before = f.rewards.state(); assert.throws(() => f.rewards.action({ kind: 'box', theme: 'forest', requestId: randomUUID() }), /集齐/); assert.deepEqual(f.rewards.state(), before);
    assert.deepEqual(before.pity, { epic: 0, legendary: 0 });
  }); } finally { f.close(); }
});

test('装备只允许已拥有的正确槽位；展示墙校验归属、徽章和重复', () => {
  const f = fixture(); try { f.as(() => {
    f.fund(); f.rewards.action({ kind: 'coins', itemId: 'forest-hat', requestId: randomUUID() });
    assert.equal(f.rewards.equip({ slot: 'hat', itemId: 'forest-hat' }).equipment.hat, 'forest-hat');
    assert.throws(() => f.rewards.equip({ slot: 'hat', itemId: 'space-hat' }), /先获得/);
    assert.throws(() => f.rewards.equip({ slot: 'background', itemId: 'forest-hat' }), /先获得/);
    const slots = ['forest-hat', null, null, null, null, null]; assert.deepEqual(f.rewards.showcase({ slots }).showcase, slots);
    assert.throws(() => f.rewards.showcase({ slots: ['forest-hat', 'forest-hat', null, null, null, null] }), /一次/);
    assert.throws(() => f.rewards.showcase({ slots: ['badge:practice-1', null, null, null, null, null] }), /已经获得/);
    assert.equal(f.rewards.equip({ slot: 'hat', itemId: null }).equipment.hat, undefined);
  }); } finally { f.close(); }
});

test('访客到期清除收藏、账本与订单；其他账号不受影响', () => {
  const f = fixture(); try { f.as(() => {
    f.fund(); f.rewards.action({ kind: 'coins', itemId: 'forest-hat', requestId: randomUUID() });
    f.store.db.prepare('UPDATE account_users SET guest_expires_at=? WHERE id=?').run(1, 'alice');
  }); assert.deepEqual(f.store.purgeExpiredGuests(2), ['alice']);
  for (const table of ['collection_profiles', 'collection_events', 'collection_ledger', 'collection_inventory', 'collection_badges', 'collection_orders']) assert.equal(f.store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id=?`).get('alice')!.n, 0);
  f.as(() => assert.equal(f.rewards.state().inventory.length, 0), 'bob');
  } finally { f.close(); }
});

test('保留原有十二件商品，五个新主题各增加十件独立收藏', () => {
  assert.equal(collectibles.length, 62);
  assert.equal(new Set(collectibles.map(i => i.id)).size, 62);
  assert.equal(new Set(collectibles.map(i => i.name)).size, 62);
  assert.equal(collectionThemes.length, 8);
  for (const theme of ['forest', 'space', 'ocean']) assert.equal(collectibles.filter(i => i.theme === theme).length, 4);
  for (const theme of ['starlight', 'candy', 'coral', 'snow', 'clockwork']) {
    const items = collectibles.filter(i => i.theme === theme);
    assert.equal(items.length, 10);
    assert.deepEqual(rarityOrder.map(rarity => items.filter(i => i.rarity === rarity).length), [4, 3, 2, 1]);
    assert.deepEqual(['hat', 'companion', 'background', 'display'].map(slot => items.filter(i => i.slot === slot).length), [4, 3, 2, 1]);
  }
});

test('新增五十件均可由综合抽卡实际获得，仍先抽稀有度再等概率选物品', () => {
  const f = fixture(); try { f.as(() => {
    f.fund(10000);
    const rarityRolls = { common: 0, rare: 60, epic: 90, legendary: 99 };
    for (const item of collectibles.slice(12)) {
      const pool = collectibles.filter(i => i.rarity === item.rarity);
      let call = 0;
      f.random(max => {
        if (call++ === 0) { assert.equal(max, 100); return rarityRolls[item.rarity]; }
        assert.equal(max, pool.length); return pool.indexOf(item);
      });
      f.store.db.prepare('UPDATE collection_profiles SET epic=0,legendary=0 WHERE user_id=?').run('alice');
      const result = f.rewards.action({ kind: 'draw', count: 1, requestId: randomUUID() });
      assert.equal(result.results![0].itemId, item.id);
      assert.equal(result.results![0].duplicate, false);
      assert.equal(call, 2);
    }
    assert.equal(f.rewards.state().inventory.length, 50);
    assert.equal(f.rewards.state().balance, 5000);
  }); } finally { f.close(); }
});

test('五个新主题盲盒各可集齐十件，不重复、不重复扣币且不改变抽卡保底', () => {
  for (const theme of ['starlight', 'candy', 'coral', 'snow', 'clockwork']) {
    const f = fixture(); try { f.as(() => {
      f.fund(4400); f.random(max => max - 1);
      f.store.db.prepare('UPDATE collection_profiles SET epic=7,legendary=23 WHERE user_id=?').run('alice');
      const acquired: string[] = [];
      for (let n = 0; n < 10; n++) {
        const request = { kind: 'box', theme, requestId: randomUUID() };
        const result = f.rewards.action(request);
        acquired.push(result.results![0].itemId);
        assert.equal(result.results![0].duplicate, false);
        assert.deepEqual(f.rewards.action(request), result);
      }
      assert.deepEqual(acquired.sort(), collectibles.filter(i => i.theme === theme).map(i => i.id).sort());
      const before = f.rewards.state();
      assert.equal(before.balance, 400);
      assert.deepEqual(before.pity, { epic: 7, legendary: 23 });
      assert.throws(() => f.rewards.action({ kind: 'box', theme, requestId: randomUUID() }), /集齐/);
      assert.deepEqual(f.rewards.state(), before);
    }); } finally { f.close(); }
  }
});

test('复习与错题解决分别计数，解决奖励仅一次，累计天数不要求连续', () => {
  const f = fixture(); try { f.as(() => {
    f.rewards.initialize();
    f.store.db.prepare('INSERT INTO study_documents VALUES(?,?,?,?,?)').run('alice', 'wrong', 'wrong-1', JSON.stringify({ id: 'wrong-1', resolved: true }), '2026-10-30T00:00:00Z');
    const review = f.quiz(3, 'review'); f.rewards.quizCompleted(review.id);
    const state = f.rewards.state(); assert.equal(state.metrics.review, 1); assert.equal(state.metrics.practice, 0); assert.equal(state.metrics.wrong, 1);
    assert.equal(state.balance, 160); assert.equal(state.dailyEarned, 60);
    f.rewards.quizCompleted(review.id); assert.equal(f.rewards.state().balance, 160);
    f.advance('2026-11-02T00:00:00Z'); f.rewards.quizCompleted(f.quiz(3, 'review').id);
    f.advance('2026-11-06T00:00:00Z'); f.rewards.quizCompleted(f.quiz(3, 'review').id);
    assert.equal(f.rewards.state().metrics.days, 3); assert.ok(f.rewards.state().achievements.some(b => b.id === 'days-3'));
  }); } finally { f.close(); }
});

test('收藏接口要求登录，禁止跨身份请求；并发消费不能透支，客户端价格不可注入', async () => {
  const store = new LearningStore(':memory:'), instance = createApp(store);
  const alice = await instance.accounts.initializeAdmin({ username: 'collect_alice', password: 'collect-alice-30', displayName: '甲' });
  const bob = await instance.accounts.register({ username: 'collect_bob', password: 'collect-bob-30', displayName: '乙' });
  const tokens = new Map([alice, bob].map(user => [user.id, instance.accounts.issue(user.id)]));
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string'); const base = `http://127.0.0.1:${address.port}`;
  const request = (url: string, data?: unknown, user = alice.id, headers: Record<string, string> = {}) => fetch(base + url, { method: data === undefined ? 'GET' : 'POST', headers: { Cookie: `mindsprout_account=${tokens.get(user)}`, 'Content-Type': 'application/json', ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
  try {
    assert.equal((await fetch(base + '/api/collections')).status, 401);
    assert.equal((await request('/api/collections', undefined, alice.id, { 'X-MindSprout-User': bob.id })).status, 401);
    store.runAsUser(alice.id, () => { store.achievements.initialize(); store.db.prepare('UPDATE collection_profiles SET balance=100 WHERE user_id=?').run(alice.id); });
    const results = await Promise.all([request('/api/collections/actions', { kind: 'draw', count: 1, requestId: randomUUID() }), request('/api/collections/actions', { kind: 'draw', count: 1, requestId: randomUUID() })]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const state = await (await request('/api/collections')).json(); assert.equal(state.inventory.length, 1); assert.equal(state.orders.length, 1); assert.equal(state.balance, 0);
    const other = await (await request('/api/collections', undefined, bob.id)).json(); assert.equal(other.inventory.length, 0); assert.equal(other.orders.length, 0);
    assert.equal((await request('/api/collections/actions', { kind: 'coins', itemId: 'ocean-hat', price: 0, requestId: randomUUID() })).status, 400);
    assert.equal((await request('/api/collections/equipment', { slot: 'hat', itemId: state.inventory[0].itemId }, bob.id)).status, 409);
  } finally { instance.speech.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); }
});

test('关闭并重新打开数据库保留库存、余额、装备、展示和幂等订单', () => {
  const filename = path.join(tmpdir(), `mindsprout-collections-${randomUUID()}.sqlite`);
  let store = new LearningStore(filename);
  const request = { kind: 'coins', itemId: 'forest-hat', requestId: randomUUID() };
  try {
    store.db.prepare('INSERT INTO account_users(id,username,display_name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)').run('persist', 'persist', '持久化测试', 'fixture', 'user', new Date().toISOString());
    store.runAsUser('persist', () => {
      store.achievements.initialize(); store.db.prepare('UPDATE collection_profiles SET balance=500 WHERE user_id=?').run('persist');
      store.achievements.action(request); store.achievements.equip({ slot: 'hat', itemId: 'forest-hat' });
      store.achievements.showcase({ slots: ['forest-hat', null, null, null, null, null] });
    });
    store.close(); store = new LearningStore(filename);
    store.runAsUser('persist', () => {
      const state = store.achievements.action(request).state;
      assert.equal(state.balance, 400); assert.equal(state.inventory.length, 1); assert.equal(state.orders.length, 1);
      assert.equal(state.equipment.hat, 'forest-hat'); assert.equal(state.showcase[0], 'forest-hat');
    });
  } finally { store.close(); for (const suffix of ['', '-wal', '-shm']) if (existsSync(filename + suffix)) unlinkSync(filename + suffix); }
});
