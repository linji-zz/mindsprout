import express from 'express';
import compression from 'compression';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { modes, type LearningEvent, type RunOptions, type SessionDetail, type Trace } from '../shared/types.ts';
import { AppError, config, keyConfigured, root } from './config.ts';
import { CourseAgent } from './agent.ts';
import { EvidenceLibrary } from './evidence.ts';
import { LearningService } from './learning.ts';
import { LearningStore } from './store.ts';
import { ImportService } from './imports.ts';
import { KnowledgeGraphService } from './knowledge-graphs.ts';
import { ContentReviewService } from './content-review.ts';
import { workbench, searchBook, courseModules } from './workbench.ts';
import { speechText, splitSpeech, speechVoices, type SpeechEvent } from '../shared/speech.ts';
import { SpeechService } from './speech.ts';
import { ttsConfig } from './config.ts';
import { assistantRouter } from './assistant.ts';
import type { AssistantRunner } from './assistant-agent.ts';
import { createAccess } from './access.ts';
import { Accounts, passwordInput } from './accounts.ts';
import { StudyService } from './study.ts';
import { studyRouter } from './study-router.ts';

// Keep the JSON API for integrations; the page negotiates a live event stream.
async function learningResponse(req: express.Request, res: express.Response,
  work: (options: RunOptions) => Promise<{ detail: SessionDetail; trace?: Trace }>) {
  if (!req.headers.accept?.includes('text/event-stream')) { res.json(await work({})); return; }
  res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const controller = new AbortController();
  const send = (event: LearningEvent) => { if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`); };
  const close = () => { if (!res.writableEnded) controller.abort(); };
  res.on('close', close);
  const heartbeat = setInterval(() => { if (!res.destroyed) res.write(': heartbeat\n\n'); }, 15000);
  try {
    const result = await work({ signal: req.accountSignal ? AbortSignal.any([controller.signal, req.accountSignal]) : controller.signal, onProgress: send });
    send({ type: 'complete', ...result });
  } catch (error) {
    send({ type: 'error', code: error instanceof AppError ? error.code : 'GENERATION_FAILED',
      message: error instanceof AppError ? error.message : '本次生成未能完成，请稍后重试。' });
  } finally { clearInterval(heartbeat); res.off('close', close); res.end(); }
}

export function createApp(store = new LearningStore(), library = new EvidenceLibrary(), agent = new CourseAgent(library, store), importService?: ImportService, graphService?: KnowledgeGraphService, reviewService?: ContentReviewService, speech = new SpeechService(), assistant?: AssistantRunner) {
  const graphs = () => graphService ??= new KnowledgeGraphService(library, undefined, undefined, config.graphConcurrency);
  const app = express(), service = new LearningService(store, library, agent, graphs);
  const imports = () => importService ??= new ImportService(library);
  const reviews = () => reviewService ??= new ContentReviewService(library, undefined, config.reviewConcurrency);
  app.disable('x-powered-by');
  app.use(compression({ threshold: 1024, filter: (req, res) =>
    !String(res.getHeader('Content-Type') || '').startsWith('text/event-stream') && compression.filter(req, res) }));
  // The cloud health check reveals no course data and never invokes a model.
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/api/') || req.path === '/') res.setHeader('Cache-Control', 'private, no-store');
    // Cloud origins are explicit; local development keeps its existing policy.
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) && !allowedOrigins.has(origin)) {
      res.status(403).json({ error: { code: 'ORIGIN', message: '此页面未获准访问学习服务。' } }); return;
    }
    next();
  });
  app.use(express.json({ limit: '128kb' }));
  const accounts = new Accounts(store.db), access = createAccess(accounts);
  store.onGuestExpiry = id => accounts.revokeUser(id);
  app.use('/api/auth', access.router);
  app.use('/api', access.requireAccess, access.requireReady, access.trackRequest,
    (req, _res, next) => store.runAsUser(req.account!.id, next));
  const study = new StudyService(store, library, agent);
  app.use('/api/study', studyRouter(study));
  app.get('/api/collections', (_req, res) => res.json(store.achievements.state()));
  app.post('/api/collections/actions', (req, res) => res.json(store.achievements.action(req.body)));
  app.post('/api/collections/equipment', (req, res) => res.json(store.achievements.equip(req.body)));
  app.post('/api/collections/showcase', (req, res) => res.json(store.achievements.showcase(req.body)));
  app.use('/api/admin', access.requireAdmin);
  app.get('/api/admin/users', (_req, res) => res.json({ users: accounts.list() }));
  app.post('/api/admin/users/:id/status', (req, res) => {
    const { disabled } = z.object({ disabled: z.boolean() }).strict().parse(req.body);
    res.json({ user: accounts.disable(req.account!.id, req.params.id, disabled) });
  });
  app.post('/api/admin/users/:id/password', async (req, res) => {
    const { password } = z.object({ password: passwordInput }).strict().parse(req.body);
    res.json({ user: await accounts.resetPassword(req.params.id, password) });
  });
  app.use('/api/assistant', assistantRouter(store.db, library, assistant, () => store.currentUserId));
  app.get('/api/health', (_req, res) => res.json({ ok: true, model: config.modelId, keyConfigured: keyConfigured(), skills: agent.skills() }));
  app.get('/api/course', (req, res) => {
    const selected = typeof req.query.moduleId === 'string' ? library.forModule(req.query.moduleId) : library.forModule(library.metadata.module.id);
    const { relativePdfPath: _p, pages: _pages, ...metadata } = selected.metadata;
    res.json({ ...metadata, modules: courseModules(library), allIssues: library.metadata.issues });
  });
  app.get('/api/catalog', (_req, res) => res.json(imports().catalog()));
  app.get('/api/workbench', (_req, res) => res.json(workbench(library, store)));
  app.get('/api/workbench/search', (req, res) => {
    const query = z.string().trim().min(1).max(160).parse(req.query.q);
    res.json(searchBook(library, query));
  });
  app.post('/api/workbench/visits', (req, res) => {
    const body = z.object({ moduleId: z.string(), section: z.string().max(160).default(''), topic: z.string().min(1).max(160) }).parse(req.body);
    const chapter = library.forModule(body.moduleId).metadata.module;
    if (body.section && !chapter.sections.includes(body.section)) throw new AppError('VALIDATION', '小节不属于所选章节。');
    store.visit(body.moduleId, body.section, body.topic); res.json({ ok: true });
  });
  app.use('/api/content-reviews', access.requireAdmin);
  app.get('/api/content-reviews', (req, res) => res.json(reviews().overview(typeof req.query.moduleId === 'string' ? req.query.moduleId : undefined)));
  app.get('/api/content-reviews/pages/:page', (req, res) => res.json(reviews().page(z.coerce.number().int().positive().parse(req.params.page))));
  app.get('/api/content-reviews/versions/:id', (req, res) => res.json(reviews().getVersion(req.params.id)));
  app.get('/api/content-reviews/versions/:id/pages/:page.png', (req, res) => res.type('image/png').sendFile(reviews().pageImage(req.params.id, z.coerce.number().int().positive().parse(req.params.page))));
  app.post('/api/content-reviews/pause', access.requireAdmin, (_req, res) => res.json(reviews().pause()));
  app.post('/api/content-reviews', access.requireAdmin, (req, res) => {
    const body = z.object({ moduleId: z.string().optional(), pdfPages: z.array(z.number().int().positive()).min(1).max(418).optional(),
      force: z.boolean().optional(), correction: z.string().trim().min(1).max(12000).optional(), baseVersionId: z.string().uuid().optional() }).parse(req.body);
    if (body.correction) {
      if (body.pdfPages?.length !== 1) throw new AppError('VALIDATION', '纠正建议须对应一页。');
      const current = reviews().page(body.pdfPages[0]).page;
      if (['running', 'queued'].includes(current.status)) throw new AppError('REVIEW_BUSY', '该页正在复核，请完成后再提交纠正。', 409);
      if (current.versionId !== body.baseVersionId) throw new AppError('REVIEW_CHANGED', '复核版本已变化，请刷新后重新提交。', 409);
    }
    res.status(202).json(reviews().start({ ...body, force: body.correction ? true : body.force }));
  });
  app.post('/api/imports', access.requireAdmin, (req, res) => {
    const body = z.object({ moduleIds: z.array(z.string().min(1).max(80)).min(1).max(23) }).parse(req.body);
    res.status(202).json({ jobs: imports().start(body.moduleIds) });
  });
  app.get('/api/knowledge-graphs/versions/:id/reading', (req, res) => res.json(graphs().version(req.params.id).reading));
  app.get('/api/knowledge-graphs/versions/:id/pages/:page.png', (req, res) => {
    const page = z.coerce.number().int().positive().parse(req.params.page);
    res.type('image/png').sendFile(graphs().pagePath(req.params.id, page));
  });
  app.get('/api/knowledge-graphs/:moduleId', (req, res) => res.json(graphs().view(req.params.moduleId)));
  app.post('/api/knowledge-graphs/:moduleId', access.requireAdmin, (req, res) => {
    const body = z.object({ retryJobId: z.string().uuid().optional() }).parse(req.body);
    res.status(202).json({ job: graphs().start(z.string().parse(req.params.moduleId), body.retryJobId) });
  });
  app.get('/api/dashboard', (_req, res) => res.json({ sessions: store.recordSessions(), stats: store.progress() }));
  app.get('/api/explorations', (_req, res) => res.json({ explorations: store.explorations() }));
  app.post('/api/sessions/:id/exploration/annotate', (req, res) => {
    const annotation = z.object({ nodeId: z.string().min(1).max(200), label: z.string().trim().max(120), note: z.string().trim().max(2000) }).strict().parse(req.body);
    res.json(store.annotateExploration(req.params.id, annotation));
  });
  app.get('/api/wrong-questions', (_req, res) => res.json(store.wrongQuestions()));
  app.get('/api/sessions/search', (req, res) => {
    const query = z.string().trim().min(1).max(160).parse(req.query.q);
    res.json({ ids: store.searchSessionIds(query) });
  });
  const sessionSelection = z.object({ ids: z.array(z.string().uuid()).min(1).transform(ids => [...new Set(ids)]) });
  app.post('/api/sessions/deletion-preview', (req, res) => res.json(service.deletionPreview(sessionSelection.parse(req.body).ids)));
  app.post('/api/sessions/delete', (req, res) => res.json(service.deleteSessions(sessionSelection.parse(req.body).ids)));
  app.post('/api/sessions/:id/rename', (req, res) => {
    const { title } = z.object({ title: z.string().trim().min(1).refine(value => Array.from(value).length <= 80) }).parse(req.body);
    res.json({ session: store.renameSession(req.params.id, title) });
  });
  app.post('/api/sessions', (req, res) => {
    const body = z.object({ topic: z.string().trim().min(1).max(160).optional(), topicId: z.string().optional(), section: z.string().max(160).optional(), mode: z.enum(modes).default('course-qa'), moduleId: z.string().default(library.metadata.module.id) }).parse(req.body);
    const module = library.forModule(body.moduleId).metadata.module;
    if (body.section && !module.sections.includes(body.section)) throw new AppError('VALIDATION', '小节不属于所选章节。');
    const topic = body.topic || '全章', section = body.section || (module.sections.includes(topic) ? topic : undefined);
    const session = store.createSession(topic, body.mode, body.moduleId, section);
    study.bindSession(session.id, body.topicId);
    res.status(201).json(store.detail(session.id));
  });
  app.get('/api/sessions/:id', (req, res) => res.json(store.detail(req.params.id)));
  const speechRequest = z.object({ target: z.object({ kind: z.enum(['message', 'feedback']), id: z.string().uuid() }).strict(), voice: z.enum(speechVoices).optional() }).strict();
  function speechParts(id: string, target: { kind: 'message' | 'feedback'; id: string }) {
    const parts = splitSpeech(speechText(store.detail(id), target));
    if (!parts.length) throw new AppError('SPEECH_UNAVAILABLE', '这条内容暂不支持朗读，请选择已完成的教学回复或评分反馈。', 404);
    return parts;
  }
  app.post('/api/sessions/:id/speech', (req, res) => {
    const { target, voice = ttsConfig.voice } = speechRequest.parse(req.body);
    res.set('Cache-Control', 'no-store').json({ parts: speechParts(req.params.id, target).length, voice });
  });
  app.post('/api/sessions/:id/speech/audio', async (req, res) => {
    const { target, part, voice = ttsConfig.voice, streaming = false } = speechRequest.extend({ part: z.number().int().nonnegative(), streaming: z.boolean().optional() }).parse(req.body);
    const text = speechParts(req.params.id, target)[part];
    if (!text) throw new AppError('SPEECH_PART', '朗读段落不存在。', 404);
    const controller = new AbortController();
    if (req.accountSignal) req.accountSignal.addEventListener('abort', () => controller.abort(), { once: true, signal: controller.signal });
    const close = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', close);
    if (!streaming) {
      try {
        const bytes = await speech.audio(text, controller.signal, voice);
        if (!res.destroyed) res.type('audio/wav').set('Cache-Control', 'no-store').send(bytes);
      } finally { res.off('close', close); }
      return;
    }
    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = async (event: SpeechEvent) => {
      if (res.destroyed || res.writableEnded) return;
      if (!res.write(`data: ${JSON.stringify(event)}\n\n`)) await once(res, 'drain', { signal: controller.signal });
    };
    const heartbeat = setInterval(() => { if (!res.destroyed) res.write(': heartbeat\n\n'); }, 15000);
    try {
      for await (const event of speech.stream(text, controller.signal, voice)) await send(event);
      await send({ type: 'complete' });
    } catch (error) {
      if (!controller.signal.aborted) await send({ type: 'error', message: error instanceof AppError ? error.message : '语音流已中断，请重新朗读。' }).catch(() => {});
    } finally { clearInterval(heartbeat); res.off('close', close); res.end(); }
  });
  app.post('/api/sessions/:id/messages', async (req, res) => {
    store.getSession(req.params.id);
    const body = z.object({ message: z.string().trim().min(1).max(4000), mode: z.enum(['auto', ...modes]).default('auto'), thinking: z.boolean().optional() }).parse(req.body);
    await learningResponse(req, res, options => service.chat(req.params.id, body.message, body.mode, { ...options, signal: options.signal ?? req.accountSignal, thinking: body.thinking }));
  });
  app.post('/api/questions/:id/answer', async (req, res) => {
    store.getQuestion(req.params.id);
    const { answer, thinking } = z.object({ answer: z.string().trim().min(1).max(4000), thinking: z.boolean().optional() }).parse(req.body);
    await learningResponse(req, res, options => service.submit(req.params.id, answer, { ...options, signal: options.signal ?? req.accountSignal, thinking }));
  });
  app.get('/api/evidence/:id', (req, res) => res.json(library.read(req.params.id)));
  app.get('/api/textbook/pages', (_req, res) => {
    res.json({ modules: library.modules,
      pages: library.metadata.pages.map(({ pdfPage, printedPage }) => ({ pdfPage, printedPage })).sort((a, b) => a.pdfPage - b.pdfPage) });
  });
  app.get('/api/textbook/chapters/:moduleId/pages', (req, res) => {
    const chapter = library.forModule(req.params.moduleId);
    res.json({ module: chapter.metadata.module,
      pages: chapter.metadata.pages.map(({ pdfPage, printedPage }) => ({ pdfPage, printedPage })).sort((a, b) => a.pdfPage - b.pdfPage) });
  });
  app.get('/api/textbook/pages/:page.png', (req, res) => {
    const page = z.coerce.number().int().parse(req.params.page);
    if (!library.metadata.pages.some(p => p.pdfPage === page)) throw new AppError('PAGE_UNAVAILABLE', '该原页尚未导入。', 404);
    // Revalidate on every use: authentication still runs before a possible 304.
    // Personal API responses retain no-store; shared textbook images never enter public caches.
    res.type('image/png').set('Cache-Control', 'private, no-cache').sendFile(path.join(library.courseDir, 'pages', `${page}.png`));
  });
  app.get('/api/textbook.pdf', (_req, res) => {
    res.type('application/pdf').setHeader('Content-Disposition', "inline; filename=clinical-nutrition.pdf");
    res.sendFile(library.pdfPath);
  });
  app.get('/api/*path', (_req, _res) => { throw new AppError('NOT_FOUND', '接口不存在。', 404); });
  const dist = path.join(root, 'dist');
  if (existsSync(dist)) {
    app.use(express.static(dist, { setHeaders: (res, file) => {
      // Only content-addressed build assets are safe for shared, immutable caching.
      if (/[/\\]assets[/\\][^/\\]+-[\w-]{6,}\.[^/\\]+$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else if (file.endsWith('.html')) res.setHeader('Cache-Control', 'private, no-store');
    } }));
    app.get('/{*path}', (_req, res) => res.set('Cache-Control', 'private, no-store').sendFile(path.join(dist, 'index.html')));
  }
  else app.get('/', (_req, res) => res.type('text').send('前端尚未构建。请运行 npm run build，或使用 npm run dev:web 开发界面。'));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent || res.destroyed) { if (!res.destroyed) res.end(); return; }
    if (error instanceof z.ZodError) { res.status(400).json({ error: { code: 'VALIDATION', message: '请求格式不正确，请检查输入。' } }); return; }
    if (error instanceof AppError) { res.status(error.status).json({ error: { code: error.code, message: error.message } }); return; }
    res.status(500).json({ error: { code: 'INTERNAL', message: '服务暂时无法完成请求，请稍后重试。' } });
  });
  return { app, store, library, service, speech, accounts, study };
}
