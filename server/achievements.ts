import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LearningStore } from './store.ts';
import { AppError } from './config.ts';
import {
  achievementDefinitions, collectibles, collectionThemeIds, rarityOrder, rarityWeights, DAILY_LIMIT, DRAW_COST, BOX_COST,
  type CollectionState, type DrawResult, type EquipSlot, type LearningMetric, type CollectionActionResult,
} from '../shared/achievements.ts';

export const collectionActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('coins'), itemId: z.string(), requestId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('mock'), itemId: z.string(), confirmed: z.literal(true), requestId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('draw'), count: z.union([z.literal(1), z.literal(10)]), requestId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('box'), theme: z.enum(collectionThemeIds), requestId: z.string().uuid() }).strict(),
]);
type EventKind = 'practice' | 'review' | 'topics' | 'wrong';
const parse = <T>(value: unknown): T => JSON.parse(String(value));
export const rewardDay = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/** Server-owned economy. Savepoints also compose with study's completion transaction. */
export class AchievementService {
  private sequence = 0;
  constructor(private store: LearningStore, private clock = () => new Date(), private roll = (max: number) => randomInt(max)) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS collection_profiles(
        user_id TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
        balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0), equipment TEXT NOT NULL DEFAULT '{}',
        showcase TEXT NOT NULL DEFAULT '[null,null,null,null,null,null]',
        epic INTEGER NOT NULL DEFAULT 0, legendary INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS collection_events(
        user_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, event_id TEXT NOT NULL, occurred_at TEXT NOT NULL, day TEXT NOT NULL,
        PRIMARY KEY(user_id,kind,event_id));
      CREATE TABLE IF NOT EXISTS collection_ledger(
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
        event_key TEXT NOT NULL, amount INTEGER NOT NULL, label TEXT NOT NULL, day TEXT NOT NULL,
        daily INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(user_id,event_key));
      CREATE INDEX IF NOT EXISTS collection_ledger_daily ON collection_ledger(user_id,day,daily);
      CREATE TABLE IF NOT EXISTS collection_inventory(
        user_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL, acquired_at TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY(user_id,item_id));
      CREATE TABLE IF NOT EXISTS collection_badges(
        user_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
        badge_id TEXT NOT NULL, unlocked_at TEXT NOT NULL, PRIMARY KEY(user_id,badge_id));
      CREATE TABLE IF NOT EXISTS collection_orders(
        id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
        request TEXT NOT NULL, kind TEXT NOT NULL, cost INTEGER NOT NULL, item_ids TEXT NOT NULL,
        results TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id,id));
    `);
  }
  private get db() { return this.store.db; }
  private get uid() { const id = this.store.currentUserId; if (!id) throw new AppError('AUTH_REQUIRED', '请先登录。', 401); return id; }
  private get now() { return this.clock().toISOString(); }
  private atomic<T>(work: () => T): T {
    const name = `collection_${++this.sequence}`;
    this.db.exec(`SAVEPOINT ${name}`);
    try { const value = work(); this.db.exec(`RELEASE ${name}`); return value; }
    catch (error) { this.db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`); throw error; }
  }
  private documents<T>(bucket: string): T[] { return this.db.prepare('SELECT payload FROM study_documents WHERE user_id=? AND bucket=?').all(this.uid, bucket).map(row => parse<T>(row.payload)); }
  private completedQuizzes(id?: string) {
    return this.db.prepare(`SELECT z.id, MAX(a.created_at) AS completed_at FROM quizzes z
      JOIN sessions s ON s.id=z.session_id JOIN questions q ON q.quiz_id=z.id
      LEFT JOIN attempts a ON a.question_id=q.id WHERE s.user_id=? AND (? IS NULL OR z.id=?)
      GROUP BY z.id HAVING COUNT(q.id)>0 AND SUM(CASE WHEN a.status='graded'
      AND json_extract(a.feedback,'$.verdict') IN ('correct','incorrect','partial') THEN 1 ELSE 0 END)=COUNT(q.id)`)
      .all(this.uid, id ?? null, id ?? null);
  }
  private addEvent(kind: EventKind, id: string, occurredAt: string) {
    return Number(this.db.prepare('INSERT OR IGNORE INTO collection_events VALUES(?,?,?,?,?)')
      .run(this.uid, kind, id, occurredAt, rewardDay(new Date(occurredAt))).changes) > 0;
  }
  initialize() {
    if (this.db.prepare('SELECT 1 FROM collection_profiles WHERE user_id=?').get(this.uid)) return;
    this.atomic(() => {
      this.db.prepare('INSERT INTO collection_profiles(user_id) VALUES(?)').run(this.uid);
      const runs = this.documents<{ quizId?: string; kind: string; completedAt?: string }>('runs');
      for (const quiz of this.completedQuizzes()) {
        const run = runs.find(r => r.quizId === quiz.id);
        this.addEvent(run?.kind === 'review' ? 'review' : 'practice', String(quiz.id), run?.completedAt || String(quiz.completed_at));
      }
      for (const topic of this.documents<{ id: string; completedAt?: string; date?: string }>('learned'))
        this.addEvent('topics', topic.id, topic.completedAt || (topic.date ? `${topic.date}T04:00:00Z` : this.now));
      for (const wrong of this.documents<{ id: string; resolved: boolean; lastDate?: string }>('wrong').filter(w => w.resolved))
        this.addEvent('wrong', wrong.id, wrong.lastDate ? `${wrong.lastDate}T04:00:00Z` : this.now);
      this.unlockBadges();
    });
  }
  private dailyEarned() { return Number(this.db.prepare('SELECT COALESCE(SUM(amount),0) AS n FROM collection_ledger WHERE user_id=? AND day=? AND daily=1').get(this.uid, rewardDay(this.clock()))!.n); }
  private credit(key: string, amount: number, label: string, daily = false) {
    if (this.db.prepare('SELECT 1 FROM collection_ledger WHERE user_id=? AND event_key=?').get(this.uid, key)) return;
    const actual = daily ? Math.min(amount, Math.max(0, DAILY_LIMIT - this.dailyEarned())) : amount;
    this.db.prepare('INSERT INTO collection_ledger VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(), this.uid, key, actual, label, rewardDay(this.clock()), daily ? 1 : 0, this.now);
    this.db.prepare('UPDATE collection_profiles SET balance=balance+?,revision=revision+1 WHERE user_id=?').run(actual, this.uid);
  }
  private metrics(): Record<LearningMetric, number> {
    const counts: Record<LearningMetric, number> = { practice: 0, review: 0, wrong: 0, topics: 0, days: 0 };
    for (const row of this.db.prepare('SELECT kind,COUNT(*) AS n FROM collection_events WHERE user_id=? GROUP BY kind').all(this.uid))
      counts[row.kind as EventKind] = Number(row.n);
    counts.days = Number(this.db.prepare("SELECT COUNT(DISTINCT day) AS n FROM collection_events WHERE user_id=? AND kind IN ('practice','review')").get(this.uid)!.n);
    return counts;
  }
  private unlockBadges() {
    const counts = this.metrics();
    for (const badge of achievementDefinitions) {
      if (counts[badge.metric] < badge.target) continue;
      const added = this.db.prepare('INSERT OR IGNORE INTO collection_badges VALUES(?,?,?)').run(this.uid, badge.id, this.now);
      if (added.changes) this.credit(`badge:${badge.id}`, badge.reward, `解锁成就「${badge.name}」`);
    }
  }
  topicCompleted(id: string) {
    this.atomic(() => {
      this.initialize();
      if (!this.addEvent('topics', id, this.now)) return;
      const today = rewardDay(this.clock());
      const n = Number(this.db.prepare("SELECT COUNT(*) AS n FROM collection_ledger WHERE user_id=? AND event_key LIKE 'topic:%' AND day=? AND daily=1").get(this.uid, today)!.n);
      if (n < 2) this.credit(`topic:${id}`, 5, '首次学完知识点', true);
      this.unlockBadges();
    });
  }
  quizCompleted(id: string) {
    this.atomic(() => {
      this.initialize();
      if (!this.completedQuizzes(id).length) return;
      const run = this.documents<{ quizId?: string; kind: string }>('runs').find(r => r.quizId === id);
      const kind = run?.kind === 'review' ? 'review' : 'practice';
      if (this.addEvent(kind, id, this.now)) {
        this.credit(`quiz:${id}`, 20, kind === 'review' ? '完成一组复习' : '完成一组练习', true);
        this.credit(`first:${rewardDay(this.clock())}`, 10, '今日首次完成练习或复习', true);
      }
      for (const wrong of this.documents<{ id: string; resolved: boolean }>('wrong').filter(w => w.resolved))
        if (this.addEvent('wrong', wrong.id, this.now)) this.credit(`wrong:${wrong.id}`, 30, '解决一道错题', true);
      this.unlockBadges();
    });
  }
  state(): CollectionState {
    this.initialize();
    const profile = this.db.prepare('SELECT * FROM collection_profiles WHERE user_id=?').get(this.uid)!;
    return {
      balance: Number(profile.balance), dailyEarned: this.dailyEarned(), dailyLimit: DAILY_LIMIT, day: rewardDay(this.clock()),
      inventory: this.db.prepare('SELECT * FROM collection_inventory WHERE user_id=? ORDER BY acquired_at,item_id').all(this.uid).map(r => ({ itemId: String(r.item_id), acquiredAt: String(r.acquired_at), source: String(r.source) })),
      achievements: this.db.prepare('SELECT * FROM collection_badges WHERE user_id=?').all(this.uid).map(r => ({ id: String(r.badge_id), unlockedAt: String(r.unlocked_at) })),
      metrics: this.metrics(), equipment: parse(profile.equipment), showcase: parse(profile.showcase),
      pity: { epic: Number(profile.epic), legendary: Number(profile.legendary) }, revision: Number(profile.revision),
      transactions: this.db.prepare('SELECT * FROM collection_ledger WHERE user_id=? ORDER BY rowid DESC LIMIT 40').all(this.uid).map(r => ({ id: String(r.id), amount: Number(r.amount), label: String(r.label), createdAt: String(r.created_at) })),
      orders: this.db.prepare('SELECT * FROM collection_orders WHERE user_id=? ORDER BY rowid DESC LIMIT 40').all(this.uid).map(r => ({ id: String(r.id), kind: r.kind as CollectionState['orders'][number]['kind'], cost: Number(r.cost), itemIds: parse(r.item_ids), createdAt: String(r.created_at) })),
    };
  }
  private owns(id: string) { return Boolean(this.db.prepare('SELECT 1 FROM collection_inventory WHERE user_id=? AND item_id=?').get(this.uid, id)); }
  private acquire(id: string, source: string) { this.db.prepare('INSERT INTO collection_inventory VALUES(?,?,?,?)').run(this.uid, id, this.now, source); }
  private choose<T>(items: T[], weight: (item: T) => number): T {
    const total = items.reduce((sum, item) => sum + weight(item), 0); let cursor = this.roll(total);
    for (const item of items) { cursor -= weight(item); if (cursor < 0) return item; }
    throw new Error('Invalid random source');
  }
  action(value: unknown): CollectionActionResult {
    const input = collectionActionSchema.parse(value);
    let results: DrawResult[] = [];
    this.atomic(() => {
      this.initialize();
      const previous = this.db.prepare('SELECT request,results FROM collection_orders WHERE user_id=? AND id=?').get(this.uid, input.requestId);
      if (previous) {
        if (previous.request !== JSON.stringify(input)) throw new AppError('REQUEST_CONFLICT', '操作编号已被使用，请重新操作。', 409);
        results = parse(previous.results); return;
      }
      const profile = this.db.prepare('SELECT * FROM collection_profiles WHERE user_id=?').get(this.uid)!;
      let cost: number, cash = false;
      const item = 'itemId' in input ? collectibles.find(i => i.id === input.itemId) : undefined;
      if (input.kind === 'coins' || input.kind === 'mock') {
        if (!item) throw new AppError('NOT_FOUND', '收藏品不存在。', 404);
        if (this.owns(item.id)) throw new AppError('ALREADY_OWNED', '已经拥有这件收藏品。', 409);
        cash = input.kind === 'mock';
        if (cash && !item.cashPrice) throw new AppError('VALIDATION', '这件收藏品只支持萌芽币兑换。');
        cost = cash ? item.cashPrice! * 100 : item.price;
        results.push({ itemId: item.id, duplicate: false, refund: 0 });
      } else cost = input.kind === 'draw' ? DRAW_COST * input.count : BOX_COST;
      if (!cash && Number(profile.balance) < cost) throw new AppError('INSUFFICIENT_COINS', '萌芽币不足，完成学习后再来看看吧。', 409);
      if (!cash) this.credit(`spend:${input.requestId}`, -cost, input.kind === 'coins' ? `兑换「${item!.name}」` : input.kind === 'draw' ? `${input.count} 次抽卡` : '开启主题盲盒');
      if (input.kind === 'draw') {
        let epic = Number(profile.epic), legendary = Number(profile.legendary);
        for (let index = 0; index < input.count; index++) {
          const guaranteed = legendary >= 49 ? 'legendary' : epic >= 9 ? 'epic' : undefined;
          const pool = rarityOrder.filter(r => !guaranteed || rarityOrder.indexOf(r) >= rarityOrder.indexOf(guaranteed));
          const rarity = this.choose(pool, r => rarityWeights[r]);
          const choices = collectibles.filter(i => i.rarity === rarity);
          const selected = choices[this.roll(choices.length)], duplicate = this.owns(selected.id), refund = duplicate ? selected.price * 0.2 : 0;
          if (duplicate) this.credit(`refund:${input.requestId}:${index}`, refund, `重复收藏「${selected.name}」补偿`);
          else this.acquire(selected.id, 'draw');
          results.push({ itemId: selected.id, duplicate, refund, ...(guaranteed ? { guaranteed } : {}) });
          epic = ['epic', 'legendary'].includes(rarity) ? 0 : epic + 1;
          legendary = rarity === 'legendary' ? 0 : legendary + 1;
        }
        this.db.prepare('UPDATE collection_profiles SET epic=?,legendary=? WHERE user_id=?').run(epic, legendary, this.uid);
      } else if (input.kind === 'box') {
        const available = collectibles.filter(i => i.theme === input.theme && !this.owns(i.id));
        if (!available.length) throw new AppError('THEME_COMPLETE', '这个主题已经集齐啦。', 409);
        const selected = this.choose(available, i => rarityWeights[i.rarity]); this.acquire(selected.id, 'box');
        results.push({ itemId: selected.id, duplicate: false, refund: 0 });
      } else this.acquire(item!.id, input.kind);
      this.db.prepare('INSERT INTO collection_orders VALUES(?,?,?,?,?,?,?,?)').run(input.requestId, this.uid, JSON.stringify(input), input.kind, cost, JSON.stringify(results.map(r => r.itemId)), JSON.stringify(results), this.now);
      this.db.prepare('UPDATE collection_profiles SET revision=revision+1 WHERE user_id=?').run(this.uid);
    });
    return { state: this.state(), results };
  }
  equip(value: unknown): CollectionState {
    const input = z.object({ slot: z.enum(['hat', 'companion', 'background']), itemId: z.string().nullable() }).strict().parse(value);
    this.atomic(() => {
      this.initialize();
      if (input.itemId && (!this.owns(input.itemId) || !collectibles.some(i => i.id === input.itemId && i.slot === input.slot)))
        throw new AppError('INVALID_EQUIPMENT', '请先获得对应槽位的装扮。', 409);
      const row = this.db.prepare('SELECT equipment FROM collection_profiles WHERE user_id=?').get(this.uid)!;
      const equipment = parse<Partial<Record<EquipSlot, string>>>(row.equipment);
      if (input.itemId) equipment[input.slot] = input.itemId; else delete equipment[input.slot];
      this.db.prepare('UPDATE collection_profiles SET equipment=?,revision=revision+1 WHERE user_id=?').run(JSON.stringify(equipment), this.uid);
    }); return this.state();
  }
  showcase(value: unknown): CollectionState {
    const { slots } = z.object({ slots: z.array(z.string().nullable()).length(6) }).strict().parse(value);
    this.atomic(() => {
      this.initialize();
      const items = slots.filter((id): id is string => Boolean(id));
      if (new Set(items).size !== items.length) throw new AppError('VALIDATION', '同一件物品只能展示一次。');
      for (const key of items) {
        const badge = key.startsWith('badge:') && this.db.prepare('SELECT 1 FROM collection_badges WHERE user_id=? AND badge_id=?').get(this.uid, key.slice(6));
        if (!badge && !this.owns(key)) throw new AppError('NOT_OWNED', '只能展示已经获得的徽章或收藏品。', 409);
      }
      this.db.prepare('UPDATE collection_profiles SET showcase=?,revision=revision+1 WHERE user_id=?').run(JSON.stringify(slots), this.uid);
    }); return this.state();
  }
}
