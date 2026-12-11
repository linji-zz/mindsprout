import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { AssistantDetail, AssistantEvent, AssistantMessage } from '../shared/assistant.ts';
import { AppError } from './config.ts';
import { AssistantAgent, type AssistantRunner } from './assistant-agent.ts';
import type { EvidenceLibrary } from './evidence.ts';
import { legacyOwner } from './account-schema.ts';
import { assistantDestinations, buildAssistantGuide } from '../shared/assistant-guide.ts';
import { redactAssistantPrivatePaths } from './assistant-privacy.ts';

export class AssistantStore {
  constructor(private db: DatabaseSync, private owner: () => string | undefined = () => undefined) {
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_sessions(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS assistant_messages(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES assistant_sessions(id), payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS assistant_messages_session ON assistant_messages(session_id);`);
    for (const row of db.prepare('SELECT id,session_id,payload FROM assistant_messages').all()) {
      const message = JSON.parse(String(row.payload)) as AssistantMessage;
      if (message.status === 'generating') this.save(String(row.session_id), { ...message, status: 'stopped' });
    }
  }
  create(): AssistantDetail {
    const id = randomUUID(); this.db.prepare('INSERT INTO assistant_sessions(id,user_id) VALUES(?,?)').run(id, this.owner() ?? legacyOwner(this.db) ?? null);
    return { id, messages: [], busy: false };
  }
  detail(id: string): AssistantDetail {
    if (!this.db.prepare('SELECT id FROM assistant_sessions WHERE id=? AND (? IS NULL OR user_id=?)').get(id, this.owner() ?? null, this.owner() ?? null)) throw new AppError('NOT_FOUND', '这段聊天已不存在，请重新开始。', 404);
    return { id, busy: false, messages: this.db.prepare('SELECT payload FROM assistant_messages WHERE session_id=? ORDER BY rowid').all(id)
      .map(row => JSON.parse(String(row.payload)) as AssistantMessage)
      .map(message => message.role === 'assistant' ? { ...message, text: redactAssistantPrivatePaths(message.text) } : message) };
  }
  save(id: string, message: AssistantMessage) {
    this.detail(id);
    this.db.prepare('INSERT INTO assistant_messages VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload')
      .run(message.id, id, JSON.stringify(message));
  }
  clear(id: string) { this.detail(id); this.db.prepare('DELETE FROM assistant_messages WHERE session_id=?').run(id); }
}

export function assistantRouter(db: DatabaseSync, library: EvidenceLibrary, runner: AssistantRunner = new AssistantAgent(), owner?: () => string | undefined) {
  const router = Router(), store = new AssistantStore(db, owner);
  const active = new Map<string, { controller: AbortController; done: Promise<void> }>();
  const detail = (id: string) => ({ ...store.detail(id), busy: active.has(id) });
  const sessionId = (value: unknown) => z.string().uuid().parse(value);
  router.post('/sessions', (_req, res) => res.status(201).json(store.create()));
  router.get('/sessions/latest', (_req, res) => {
    const row = db.prepare('SELECT id FROM assistant_sessions WHERE user_id=? ORDER BY rowid DESC LIMIT 1').get(owner?.() ?? null);
    res.json(row ? detail(String(row.id)) : null);
  });
  router.get('/sessions/:id', (req, res) => res.set('Cache-Control', 'no-store').json(detail(sessionId(req.params.id))));
  router.post('/sessions/:id/clear', (req, res) => {
    const id = sessionId(req.params.id);
    store.detail(id);
    if (active.has(id)) throw new AppError('ASSISTANT_BUSY', '请先停止回答，再清空聊天。', 409);
    store.clear(id); res.json(detail(id));
  });
  router.post('/sessions/:id/stop', async (req, res) => {
    const id = sessionId(req.params.id), run = active.get(id);
    store.detail(id);
    run?.controller.abort(); await run?.done;
    res.json(detail(id));
  });
  router.post('/sessions/:id/messages', async (req, res) => {
    const id = sessionId(req.params.id);
    const body = z.object({ message: z.string().trim().min(1).max(4000),
      location: z.object({ page: z.enum(assistantDestinations.map(item => item.id)), moduleId: z.string().max(100).optional() }).optional(),
      context: z.object({ moduleId: z.string().max(100), section: z.string().max(200).optional(), topic: z.string().max(200).optional() }).optional() }).parse(req.body);
    const previous = detail(id);
    if (active.has(id)) throw new AppError('ASSISTANT_BUSY', '小芽正在回答，请稍等或先停止。', 409);
    const selected = body.location?.moduleId ? library.forModule(body.location.moduleId).metadata.module : undefined;
    const guide = buildAssistantGuide({ role: req.account?.role, guest: req.account?.guestExpiresAt != null, page: body.location?.page,
      chapter: selected ? `${selected.chapter} ${selected.title}` : undefined });
    let background: string | undefined, contextLabel: string | undefined;
    if (body.context) {
      const chapter = library.forModule(body.context.moduleId), module = chapter.metadata.module;
      if (body.context.section && !module.sections.includes(body.context.section)) throw new AppError('VALIDATION', '请选择当前章节的小节。');
      const chunks = chapter.search(`${body.message} ${body.context.topic || ''} ${body.context.section || ''}`, body.context.section, 4);
      contextLabel = `${module.chapter} ${module.title}`;
      background = JSON.stringify({ chapter: contextLabel, section: body.context.section, topic: body.context.topic,
        excerpts: chunks.map(c => ({ text: c.text.slice(0, 2400), printedPage: c.printedPage, section: c.section })),
        note: chunks.length ? '摘录仅供本轮参考' : '本轮没有检索到相关教材摘录，不能声称有教材依据' });
    }
    const controller = new AbortController();
    if (req.accountSignal) req.accountSignal.addEventListener('abort', () => controller.abort(), { once: true, signal: controller.signal });
    let finish!: () => void;
    const done = new Promise<void>(resolve => { finish = resolve; });
    active.set(id, { controller, done });
    const user: AssistantMessage = { id: randomUUID(), role: 'user', text: body.message, status: 'complete', createdAt: new Date().toISOString(), contextLabel };
    const answer: AssistantMessage = { id: randomUUID(), role: 'assistant', text: '', status: 'generating', createdAt: new Date().toISOString() };
    store.save(id, user); store.save(id, answer);
    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (event: AssistantEvent) => { if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`); };
    const close = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', close);
    const heartbeat = setInterval(() => { if (!res.destroyed) res.write(': heartbeat\n\n'); }, 15000);
    let lastSaved = Date.now();
    try {
      answer.text = await runner.run({ history: [...previous.messages, user], background, guide, signal: controller.signal,
        onDelta(text) {
          if (controller.signal.aborted) return;
          answer.text += text; send({ type: 'delta', text });
          if (Date.now() - lastSaved > 500) { store.save(id, answer); lastSaved = Date.now(); }
        } });
      controller.signal.throwIfAborted(); answer.status = 'complete'; store.save(id, answer);
      active.delete(id); send({ type: 'complete', detail: detail(id) });
    } catch (error) {
      answer.status = controller.signal.aborted ? 'stopped' : 'error'; store.save(id, answer);
      active.delete(id);
      send({ type: 'error', message: controller.signal.aborted ? '已停止回答。' : error instanceof AppError ? error.message : '小芽暂时没有连接上，请再试一次。', detail: detail(id) });
    } finally {
      clearInterval(heartbeat); active.delete(id); finish(); res.off('close', close); res.end();
    }
  });
  return router;
}
