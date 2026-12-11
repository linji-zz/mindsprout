import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AppError } from './config.ts';
import type { LearningStore } from './store.ts';
import type { EvidenceLibrary } from './evidence.ts';
import type { CourseAgent } from './agent.ts';
import { courseModules } from './workbench.ts';
import { questionSchema, type Feedback, type PrivateQuestion, type RunOptions } from '../shared/types.ts';
import type { StudyTopic, StudySettings, StudyPlan, StudyTask, StudyReview, StudyRun, StudyResource, StudyTarget, StudyWrong, StudyDashboard, StudyAnalysis, TopicAnalysis } from '../shared/study.ts';

export const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
export const studyDate = z.string().regex(dayPattern).refine(value => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, '日期无效');
export const settingsSchema = z.object({ minutes: z.number().int().min(10).max(1440), weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).transform(v => [...new Set(v)]), timezone: z.string().max(80).refine(value => { try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; } }, '时区无效') });
export const planSchema = settingsSchema.extend({ title: z.string().trim().min(1).max(100), topicIds: z.array(z.string()).min(1), deadline: studyDate.optional(), replace: z.enum(['archive', 'replace']).optional() }).strict();
const rectSchema = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]).refine(r => r[2] > r[0] && r[3] > r[1], '框选区域无效');
const sourceSchema = z.object({ sourceId: z.string(), quote: z.string().max(2000), pdfPage: z.number().int().positive(), printedPage: z.string(), section: z.string(), title: z.string(), edition: z.string(), reviewVersionId: z.string().uuid().optional(), bbox:z.array(z.number()).length(4).optional(),pageWidth:z.number().positive().optional(),pageHeight:z.number().positive().optional() });
export const targetSchema = z.object({ kind: z.enum(['none', 'topic', 'page', 'citation', 'message', 'question']), topicId: z.string().optional(), moduleId: z.string().optional(), page: z.number().int().positive().optional(), sha: z.string().max(128).optional(), sessionId: z.string().uuid().optional(), itemId: z.string().optional(), versionId: z.string().uuid().optional(), versionKind: z.enum(['graph', 'review']).optional(), source: sourceSchema.optional(), rect: rectSchema.optional() }).strict();
export const resourceSchema = z.object({ kind: z.enum(['note', 'bookmark', 'annotation']), title: z.string().trim().min(1).max(160), body: z.string().max(24000), tags: z.array(z.string().trim().min(1).max(40)).max(20), target: targetSchema, color: z.enum(['yellow', 'green', 'pink']).default('yellow') }).strict();
type Row = Record<string, unknown>;
type WrongState = { id: string; enrolled: boolean; resolved: boolean; streak: number; lastDate?: string; due?: string; lastRunId?: string };
const intervals = [1, 3, 7, 14, 30];
const stamp = () => new Date().toISOString();
export function dateInZone(time: Date, timezone: string) { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(time); }
export function addDays(date: string, days: number) { const value = new Date(date + 'T12:00:00Z'); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10); }
export function topicIdentity(moduleId: string, section: string, name: string) { return 'kp_' + createHash('sha256').update(JSON.stringify([moduleId, section.normalize('NFKC').trim(), name.normalize('NFKC').trim()])).digest('hex').slice(0, 24); }

/** All personal reads and writes require the request's AsyncLocalStorage identity. */
export class StudyService {
  private cachedModules?: ReturnType<typeof courseModules>;
  private catalogue: StudyTopic[] = [];
  private generating = new Set<string>();
  constructor(readonly store: LearningStore, readonly library: EvidenceLibrary, readonly agent: CourseAgent, private clock: () => Date = () => new Date()) {
    store.db.prepare("UPDATE study_documents SET payload=json_set(payload,'$.status','failed','$.error','上次生成已中断，请重试。') WHERE bucket='runs' AND json_extract(payload,'$.status')='generating'").run();
    store.studyHooks = { quiz: (sid, qid) => this.linkQuiz(sid, qid), grade: qid => this.graded(qid), deleting: ids => this.beforeDelete(ids) };
  }
  private get uid() { const id = this.store.currentUserId; if (!id) throw new AppError('AUTH_REQUIRED', '请先登录。', 401); return id; }
  list<T>(bucket: string): T[] { return this.store.db.prepare('SELECT payload FROM study_documents WHERE user_id=? AND bucket=? ORDER BY rowid').all(this.uid, bucket).map(row => JSON.parse(String(row.payload))); }
  get<T>(bucket: string, id: string): T {
    const row = this.store.db.prepare('SELECT payload FROM study_documents WHERE user_id=? AND bucket=? AND id=?').get(this.uid, bucket, id);
    if (!row) throw new AppError('NOT_FOUND', '内容不存在。', 404); return JSON.parse(String(row.payload));
  }
  private put<T extends { id: string }>(bucket: string, value: T): T { this.store.db.prepare('INSERT INTO study_documents VALUES(?,?,?,?,?) ON CONFLICT(user_id,bucket,id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at').run(this.uid, bucket, value.id, JSON.stringify(value), stamp()); return value; }
  private remove(bucket: string, id: string) { this.store.db.prepare('DELETE FROM study_documents WHERE user_id=? AND bucket=? AND id=?').run(this.uid, bucket, id); }
  private transaction<T>(work: () => T): T { this.store.db.exec('SAVEPOINT study_work'); try { const value = work(); this.store.db.exec('RELEASE study_work'); return value; } catch (error) { this.store.db.exec('ROLLBACK TO study_work; RELEASE study_work'); throw error; } }
  topics(): StudyTopic[] {
    const modules = courseModules(this.library);
    if (modules !== this.cachedModules) {
      this.cachedModules = modules;
      this.catalogue = modules.flatMap(module => module.sections.flatMap(section => {
        const names = module.topics?.find(t => t.section === section)?.names || [];
        const chunks = this.library.index.chunks.filter(c => c.moduleId === module.id && c.section === section && !c.retired);
        return [...new Set(names.length ? names : [section])].map(name => ({ id: topicIdentity(module.id, section, name), moduleId: module.id, chapter: `${module.chapter} ${module.title}`, section, name, page: chunks.find(c => c.text.includes(name))?.pdfPage || chunks[0]?.pdfPage || module.pdfPages[0], sha: this.library.metadata.sha256 }));
      }));
    }
    return this.catalogue;
  }
  topic(id: string) { const topic = this.topics().find(t => t.id === id); if (!topic) throw new AppError('TOPIC_CHANGED', '知识点已变化，请重新选择或关联。', 409); return topic; }
  settings(): StudySettings { return this.list<StudySettings & { id: string }>('settings')[0] || { minutes: 30, weekdays: [0,1,2,3,4,5,6], timezone: 'Asia/Hong_Kong' }; }
  updateSettings(value: unknown) { const settings = settingsSchema.parse(value); this.put('settings', { ...settings, id: 'settings' }); return settings; }
  today() { return dateInZone(this.clock(), this.settings().timezone); }
  private sessionTopic(id: string) { this.store.getSession(id); return this.store.db.prepare('SELECT topic_id FROM study_session_topics WHERE session_id=?').get(id)?.topic_id as string | undefined; }
  bindSession(id: string, requested?: string) {
    const session = this.store.getSession(id);
    const exact = this.topics().filter(t => t.moduleId === session.moduleId && (!session.section || t.section === session.section) && t.name === session.topic);
    const topic = requested ? this.topic(requested) : exact.length === 1 ? exact[0] : undefined;
    if (topic && topic.moduleId !== session.moduleId) throw new AppError('VALIDATION', '知识点不属于该章节。');
    if (topic) this.store.db.prepare('INSERT INTO study_session_topics VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET topic_id=excluded.topic_id').run(id, topic.id);
    return topic?.id;
  }
  linkQuiz(sessionId: string, quizId: string) {
    if (!this.store.currentUserId) return;
    const selected = this.sessionTopic(sessionId), session = this.store.getSession(sessionId);
    for (const row of this.store.db.prepare('SELECT id,private_json FROM questions WHERE quiz_id=?').all(quizId)) {
      const q = JSON.parse(String(row.private_json)) as PrivateQuestion;
      const exact = this.topics().filter(t => t.moduleId === session.moduleId && (!session.section || session.section === t.section) && t.name === q.topic);
      const topicId = selected || (exact.length === 1 ? exact[0].id : undefined);
      if (topicId) this.store.db.prepare('INSERT OR IGNORE INTO study_question_topics(question_id,topic_id) VALUES(?,?)').run(String(row.id), topicId);
    }
  }
  associate(questionId: string, topicId: string) {
    const question = this.store.getQuestion(questionId), topic = this.topic(topicId), session = this.store.getSession(question.sessionId);
    if (topic.moduleId !== session.moduleId) throw new AppError('VALIDATION', '只能关联同章知识点。');
    if (this.list<StudyRun>('runs').some(run => run.quizId === question.quizId)) throw new AppError('VALIDATION', '复测的知识点由任务确定，不能单独改动。');
    this.store.db.prepare('INSERT INTO study_question_topics(question_id,topic_id) VALUES(?,?) ON CONFLICT(question_id) DO UPDATE SET topic_id=excluded.topic_id').run(questionId, topicId);
    return { ok: true };
  }
  completeTopic(topicId: string) {
    this.topic(topicId);
    this.store.achievements.initialize();
    this.transaction(() => {
      if (!this.list<{ id: string }>('learned').some(t => t.id === topicId)) {
        this.put('learned', { id: topicId, date: this.today(), completedAt: stamp() });
        this.put<StudyReview>('reviews', { id: topicId, topicId, stage: 0, due: addDays(this.today(), 1), paused: false });
      }
      this.store.achievements.topicCompleted(topicId);
    });
    return { ok: true };
  }
  reviewChange(id: string, value: { due?: string; paused?: boolean }) { const review = this.get<StudyReview>('reviews', id); if (value.due) studyDate.parse(value.due); return this.put('reviews', { ...review, ...value }); }
  private schedule(plan: StudyPlan, tasks: StudyTask[], from: string, reserved = new Map<string, number>()) {
    let date = from;
    for (const task of tasks) {
      for (;;) {
        const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
        if (plan.weekdays.includes(weekday) && (reserved.get(date) || 0) + task.minutes <= plan.minutes) break;
        date = addDays(date, 1);
      }
      reserved.set(date, (reserved.get(date) || 0) + task.minutes);
      this.put('tasks', { ...task, date, originalDate: task.originalDate || date });
    }
  }
  private reserved(plan: StudyPlan) {
    const result = new Map<string, number>();
    const reserve = (date: string, minutes: number) => { if (date >= this.today() && plan.weekdays.includes(new Date(date + 'T12:00:00Z').getUTCDay())) result.set(date, Math.min(plan.minutes, (result.get(date) || 0) + minutes)); };
    for (const review of this.list<StudyReview>('reviews').filter(r => !r.paused)) reserve(review.due < this.today() ? this.today() : review.due, 6);
    for (const wrong of this.wrong().filter(w => w.enrolled && !w.resolved)) reserve(wrong.due && wrong.due >= this.today() ? wrong.due : this.today(), 3);
    return result;
  }
  createPlan(value: unknown) {
    const input = planSchema.parse(value), topicIds = [...new Set(input.topicIds)]; topicIds.forEach(id => this.topic(id));
    if (input.deadline && input.deadline < this.today()) throw new AppError('VALIDATION', '考试日期不能早于今天。');
    const active = this.list<StudyPlan>('plans').filter(p => p.status === 'active');
    if (active.length && !input.replace) throw new AppError('ACTIVE_PLAN', '已有正在执行的计划，请选择替换或归档。', 409);
    return this.transaction(() => {
      for (const old of active) { this.put('plans', { ...old, status: 'archived' }); for (const task of this.list<StudyTask>('tasks').filter(t => t.planId === old.id && t.status === 'pending')) this.put('tasks', { ...task, status: 'cancelled' }); if (input.replace === 'replace') { this.remove('plans', old.id); for (const task of this.list<StudyTask>('tasks').filter(t => t.planId === old.id)) this.remove('tasks', task.id); } }
      const plan: StudyPlan = { id: randomUUID(), title: input.title, topicIds, minutes: input.minutes, weekdays: input.weekdays, timezone: input.timezone, deadline: input.deadline, status: 'active', createdAt: stamp() };
      this.put('plans', plan); this.updateSettings(input);
      const learned = new Set(this.list<{ id: string }>('learned').map(t => t.id));
      const tasks = topicIds.filter(id => !learned.has(id)).flatMap(id => { const topic = this.topic(id); return (['read','learn','practice'] as const).map(kind => ({ id: randomUUID(), planId: plan.id, topicId: id, kind, title: `${{ read: '阅读', learn: '学习', practice: '练习' }[kind]} · ${topic.name}`, date: '', originalDate: '', minutes: kind === 'learn' ? 10 : kind === 'read' ? 5 : 6, status: 'pending' as const })); });
      this.schedule(plan, tasks, this.today(), this.reserved(plan)); return plan;
    });
  }
  changePlan(id: string, value: { status?: StudyPlan['status']; settings?: StudySettings; deadline?: string | null; topicIds?: string[]; reschedule?: boolean; delete?: boolean }) {
    const plan = this.get<StudyPlan>('plans', id);
    if (value.status === 'active' && this.list<StudyPlan>('plans').some(p => p.id !== id && p.status === 'active')) throw new AppError('ACTIVE_PLAN', '请先暂停或归档当前计划。', 409);
    if (value.settings) settingsSchema.parse(value.settings);
    if (value.deadline) studyDate.parse(value.deadline);
    value.topicIds?.forEach(topicId => this.topic(topicId));
    return this.transaction(() => {
      const next = { ...plan, ...(value.settings || {}), ...(value.topicIds ? { topicIds: [...new Set(value.topicIds)] } : {}), ...(value.deadline !== undefined ? { deadline: value.deadline || undefined } : {}), status: value.status || plan.status };
      if (value.delete) { for (const task of this.list<StudyTask>('tasks').filter(t => t.planId === id)) this.remove('tasks', task.id); this.remove('plans', id); return { deleted: true }; }
      this.put('plans', next);
      if (value.settings) this.updateSettings(value.settings);
      let tasks = this.list<StudyTask>('tasks').filter(t => t.planId === id && t.status === 'pending');
      if (value.topicIds) {
        for (const task of tasks.filter(t => !next.topicIds.includes(t.topicId!))) this.put('tasks', { ...task, status: 'cancelled' });
        const existing = new Set(this.list<StudyTask>('tasks').filter(t => t.planId === id && t.status !== 'cancelled').map(t => t.topicId));
        for (const topicId of next.topicIds.filter(t => !existing.has(t))) for (const kind of ['read','learn','practice'] as const) this.put<StudyTask>('tasks', { id: randomUUID(), planId: id, topicId, kind, title: `${kind === 'read' ? '阅读' : kind === 'learn' ? '学习' : '练习'} · ${this.topic(topicId).name}`, date: this.today(), originalDate: this.today(), minutes: kind === 'learn' ? 10 : kind === 'read' ? 5 : 6, status: 'pending' });
        tasks = this.list<StudyTask>('tasks').filter(t => t.planId === id && t.status === 'pending');
      }
      if (value.reschedule) this.schedule(next, tasks, this.today(), this.reserved(next));
      return next;
    });
  }
  changeTask(id: string, value: { status?: StudyTask['status']; date?: string }) {
    const task = this.get<StudyTask>('tasks', id); if (value.date) studyDate.parse(value.date);
    if (task.status === 'done') throw new AppError('TASK_COMPLETED', '已完成任务保留原日期。', 409);
    if (value.status === 'done' && !['read','learn'].includes(task.kind)) throw new AppError('PRACTICE_REQUIRED', '请完成对应题目及评分后自动完成任务。', 409);
    if (value.status === 'done' && task.kind === 'learn') this.completeTopic(task.topicId!);
    return this.put('tasks', { ...task, ...value, ...(value.status === 'done' ? { completedAt: stamp(), completedDate: this.today() } : {}) });
  }
  wrong(): StudyWrong[] {
    const states = new Map(this.list<WrongState>('wrong').map(s => [s.id, s]));
    return this.store.wrongQuestions().filter(item => !this.list<StudyRun>('runs').some(r => r.quizId === item.quizId && ['original','variant'].includes(r.kind))).map(item => {
      const state = states.get(item.question.id);
      const topicId = this.store.db.prepare('SELECT topic_id FROM study_question_topics WHERE question_id=?').get(item.question.id)?.topic_id as string | undefined;
      return { id: item.question.id, sessionId: item.sessionId, moduleId: item.moduleId, topicId, prompt: item.question.prompt, topic: item.question.topic, submittedAnswer: item.question.submittedAnswer, nextPractice: item.question.feedback?.nextPractice, enrolled: state?.enrolled || false, resolved: state?.resolved || false, streak: state?.streak || 0, lastDate: state?.lastDate, due: state?.due };
    });
  }
  enrollWrong(id: string, enrolled: boolean) {
    if (!this.wrong().some(w => w.id === id)) throw new AppError('NOT_FOUND', '错题不存在。', 404);
    const previous = this.list<WrongState>('wrong').find(w => w.id === id);
    return this.put<WrongState>('wrong', { id, resolved: false, streak: 0, due: this.today(), ...previous, enrolled });
  }
  async startRun(value: { kind: StudyRun['kind']; topicId?: string; wrongId?: string; taskId?: string }, options: RunOptions = {}) {
    const task = value.taskId ? this.get<StudyTask>('tasks', value.taskId) : undefined;
    if (task && task.status !== 'pending') throw new AppError('TASK_COMPLETED', '此任务已结束。', 409);
    if (task && task.topicId !== value.topicId) throw new AppError('VALIDATION', '任务与知识点不匹配。');
    if (task && (task.kind !== 'practice' || value.kind !== 'practice')) throw new AppError('VALIDATION', '计划练习必须完成对应的整组练习题。');
    const wrong = value.wrongId ? this.wrong().find(w => w.id === value.wrongId) : undefined;
    if (value.wrongId && !wrong) throw new AppError('NOT_FOUND', '错题不存在。', 404);
    if (['original','variant'].includes(value.kind) && !wrong) throw new AppError('VALIDATION', '请选择原错题。');
    if (wrong && !['original','variant'].includes(value.kind)) throw new AppError('VALIDATION', '错题只能用于原题重做或变式复测。');
    if (wrong?.topicId && value.topicId && wrong.topicId !== value.topicId) throw new AppError('VALIDATION', '复测知识点必须与原错题一致。');
    const topic = value.topicId ? this.topic(value.topicId) : wrong?.topicId ? this.topic(wrong.topicId) : undefined;
    if (!topic && !wrong) throw new AppError('VALIDATION', '请选择知识点。');
    if (wrong && topic && topic.moduleId !== wrong.moduleId) throw new AppError('VALIDATION', '复测必须使用原错题章节。');
    const active = this.list<StudyRun>('runs').find(r => r.kind === value.kind && r.topicId === topic?.id && r.wrongId === wrong?.id && r.taskId === task?.id && !['completed','failed'].includes(r.status));
    if (active) { if (active.status === 'generating') throw new AppError('BUSY', '正在生成这组题，请稍候。', 409); return this.store.detail(active.sessionId); }
    const key = `${this.uid}:${value.kind}:${topic?.id}:${wrong?.id}:${task?.id}`;
    if (this.generating.has(key)) throw new AppError('BUSY', '正在生成，请稍候。', 409);
    this.generating.add(key);
    const session = this.store.createSession(topic?.name || wrong!.topic, 'self-test', topic?.moduleId || wrong!.moduleId, topic?.section);
    if (topic) this.bindSession(session.id, topic.id);
    const run: StudyRun = { id: randomUUID(), kind: value.kind, topicId: topic?.id, wrongId: wrong?.id, taskId: task?.id, sessionId: session.id, status: 'generating', createdAt: stamp() }; this.put('runs', run);
    if (task) this.put('tasks', { ...task, runId: run.id, sessionId: session.id });
    try {
      let questions: PrivateQuestion[], title: string;
      if (value.kind === 'original') { questions = [this.store.getQuestion(wrong!.id).question]; title = '原题重做'; }
      else {
        const count = value.kind === 'variant' ? 1 : 3;
        const schema = z.object({ kind: z.literal('quiz'), title: z.string(), questions: z.array(questionSchema).length(count) });
        const previous = wrong ? this.store.getQuestion(wrong.id).question : undefined;
        const generated = await this.agent.run('self-test', session.id,
          `依据当前章节教材，为${JSON.stringify(topic?.name || wrong?.topic)}生成${count}道复习题。只考查此知识点。至少检索并核对教材，所有题目需有有效引用。${previous ? `这是错题变式，请保持原题考查概念和难度，改变表述或情境，不能直接复述原答案。原题资料：${JSON.stringify(previous)}` : '包含单选与简答题。'}`, schema, 'quiz', options);
        options.signal?.throwIfAborted(); questions = generated.output.questions; title = generated.output.title;
      }
      options.signal?.throwIfAborted();
      const quizId = this.store.createQuiz(session.id, title, questions);
      this.store.addMessage(session.id, { role: 'assistant', mode: 'self-test', text: `本组${questions.length}题，完成评分后更新任务与复习安排。`, quizId });
      this.put('runs', { ...run, quizId, status: 'ready', updatedAt: stamp() }); return this.store.detail(session.id);
    } catch (error) { this.put('runs', { ...run, status: 'failed', updatedAt: stamp(), error: options.signal?.aborted ? '生成已停止，可重试。' : error instanceof AppError ? error.message : '生成失败，请重试。' }); throw error; }
    finally { this.generating.delete(key); }
  }
  private graded(questionId: string) {
    if (!this.store.currentUserId) return;
    this.store.db.prepare('UPDATE study_question_topics SET graded_at=COALESCE(graded_at,?) WHERE question_id=?').run(stamp(), questionId);
    const question = this.store.getQuestion(questionId);
    const run = this.list<StudyRun>('runs').find(r => r.quizId === question.quizId);
    if (!run || run.status === 'completed') return;
    const quiz = this.store.quizzes(run.sessionId).find(q => q.id === run.quizId)!;
    if (!quiz.questions.every(q => q.status === 'graded')) return;
    if (quiz.questions.some(q => q.feedback?.verdict === 'uncertain')) { this.put('runs', { ...run, status: 'waiting', updatedAt: stamp() }); return; }
    const correct = quiz.questions.filter(q => q.feedback?.verdict === 'correct').length, date = this.today();
    this.transaction(() => {
      this.put('runs', { ...run, status: 'completed', updatedAt: stamp(), correct, total: quiz.questions.length, completedAt: stamp(), completedDate: date });
      if (run.kind === 'review' && run.topicId) {
        const previous = this.list<StudyReview>('reviews').find(r => r.id === run.topicId) || { id: run.topicId, topicId: run.topicId, stage: 0, due: date, paused: false };
        const stage = correct === 3 ? Math.min(4, previous.stage + 1) : correct === 2 ? previous.stage : 0;
        this.put('reviews', { ...previous, stage, due: addDays(date, correct === 3 ? intervals[stage] : 1), lastDate: date, lastRunId: run.id });
      }
      if (run.wrongId && run.kind === 'variant') {
        const previous = this.list<WrongState>('wrong').find(w => w.id === run.wrongId) || { id: run.wrongId, enrolled: false, resolved: false, streak: 0 };
        const streak = correct === quiz.questions.length ? previous.lastDate === date ? previous.streak : previous.streak + 1 : 0;
        this.put('wrong', { ...previous, streak, resolved: streak >= 2, lastDate: date, due: addDays(date, 1), lastRunId: run.id });
      }
      if (run.taskId) { const task = this.list<StudyTask>('tasks').find(t => t.id === run.taskId); if (task?.status === 'pending') this.put('tasks', { ...task, status: 'done', completedAt: stamp(), completedDate: date }); }
    });
  }
  retryUncertain(runId: string) {
    const run = this.get<StudyRun>('runs', runId); if (run.status !== 'waiting') throw new AppError('VALIDATION', '这组题没有待确认评分。');
    // Keep the original answer and feedback trace. Regrade through the existing answer endpoint.
    this.store.getSession(run.sessionId);
    this.store.db.prepare("UPDATE attempts SET status='failed' WHERE question_id IN (SELECT id FROM questions WHERE quiz_id=?) AND json_extract(feedback,'$.verdict')='uncertain'").run(run.quizId!);
    this.put('runs', { ...run, status: 'ready', updatedAt: stamp() }); return this.store.detail(run.sessionId);
  }
  dashboard(): StudyDashboard {
    const date = this.today(), settings = this.settings(), plans = this.list<StudyPlan>('plans'), reviews = this.list<StudyReview>('reviews'), wrong = this.wrong();
    const all = this.list<StudyTask>('tasks'), tasks = all.filter(t => !t.planId || plans.some(p => p.id === t.planId && p.status === 'active'));
    const virtual: StudyTask[] = [
      ...reviews.filter(r => !r.paused).map(r => ({ id: `review:${r.id}`, topicId: r.topicId, kind: 'review' as const, title: `复习 · ${this.topics().find(t => t.id === r.topicId)?.name || '来源已变化'}`, date: r.due, originalDate: r.due, minutes: 6, status: 'pending' as const })),
      ...wrong.filter(w => w.enrolled && !w.resolved).map(w => ({ id: `wrong:${w.id}`, topicId: w.topicId, wrongId: w.id, kind: 'wrong' as const, title: `错题复测 · ${w.topic}`, date: w.due || date, originalDate: w.due || date, minutes: 3, status: 'pending' as const })),
    ];
    const ordered = [...virtual, ...tasks].sort((a,b) => ({review:0,wrong:1,read:2,learn:3,practice:4}[a.kind] - {review:0,wrong:1,read:2,learn:3,practice:4}[b.kind]) || a.date.localeCompare(b.date));
    const totalMinutes = ordered.filter(t => t.status === 'pending' && t.date <= date).reduce((n,t) => n+t.minutes,0);
    const plan = plans.find(p => p.status === 'active'), last = plan ? all.filter(t => t.planId === plan.id && t.status === 'pending').map(t => t.date).sort().at(-1) : undefined;
    const budget = settings.weekdays.includes(new Date(date+'T12:00:00Z').getUTCDay()) ? settings.minutes : 0;
    const runs = this.list<StudyRun>('runs').map(run => {
      const topic = this.topics().find(topic => topic.id === run.topicId);
      const overview: NonNullable<StudyRun['overview']> = { updatedAt: run.updatedAt || run.completedAt || run.createdAt, total: 0, answered: 0, graded: 0, uncertain: 0, grading: 0, failed: 0, sourceStatus: run.topicId && !topic ? 'changed' : 'available' };
      try {
        const session = this.store.getSession(run.sessionId), module = this.library.modules.find(module => module.id === session.moduleId);
        Object.assign(overview, { moduleId: session.moduleId, chapter: module ? `${module.chapter} ${module.title}` : undefined, section: session.section, title: session.title, updatedAt: [overview.updatedAt, session.updatedAt].sort().at(-1)! });
        const questions = this.store.quizzes(run.sessionId).find(quiz => quiz.id === run.quizId)?.questions || [];
        overview.total = questions.length;
        for (const question of questions) {
          if (question.submittedAnswer !== undefined) overview.answered++;
          if (question.status === 'graded' && question.feedback?.verdict === 'uncertain') overview.uncertain++;
          else if (question.status === 'graded') overview.graded++;
          else if (question.status === 'grading') overview.grading++;
          else if (question.status === 'failed') overview.failed++;
        }
        if (run.quizId) {
          const latest = this.store.db.prepare('SELECT MAX(a.created_at) AS updated FROM attempts a JOIN questions q ON q.id=a.question_id WHERE q.quiz_id=?').get(run.quizId)?.updated;
          if (latest && String(latest) > overview.updatedAt) overview.updatedAt = String(latest);
        }
      } catch { overview.sourceStatus = 'deleted'; }
      return { ...run, overview };
    });
    return { date, settings, plans, tasks: ordered, reviews, runs, wrong, learned: this.list<{id:string}>('learned').map(t=>t.id), budget, totalMinutes, overflowMinutes: Math.max(0, totalMinutes-budget), warning: plan?.deadline && last && last > plan.deadline ? `按当前安排预计 ${last} 完成，晚于考试日期 ${plan.deadline}。请缩小范围、增加时间或调整日期。` : undefined };
  }
  private validateTarget(target: StudyTarget) {
    if (target.kind === 'topic') this.topic(target.topicId || '');
    if (target.kind === 'page' || target.kind === 'citation') {
      const module = this.library.modules.find(m => m.id === target.moduleId);
      if (!module || !target.page || target.page < module.pdfPages[0] || target.page > module.pdfPages[1]) throw new AppError('VALIDATION', '教材页不属于所选章节。');
      if (!target.sha) target.sha = this.library.metadata.sha256;
    }
    if (target.kind === 'message' || target.kind === 'question') {
      if (!target.sessionId) throw new AppError('VALIDATION', '缺少来源学习记录。');
      const detail = this.store.detail(target.sessionId);
      if (target.kind === 'message' && !detail.messages.some(m => m.id === target.itemId)) throw new AppError('NOT_FOUND', '学习回复不存在。', 404);
      if (target.kind === 'question' && !detail.quizzes.some(q => q.questions.some(v => v.id === target.itemId))) throw new AppError('NOT_FOUND', '题目不存在。', 404);
    }
  }
  saveResource(value: unknown, id?: string) {
    const input = resourceSchema.parse(value);
    const previous = id ? this.get<StudyResource>('resources', id) : undefined;
    // An owned resource remains editable when its original source disappears.
    // New or changed associations still go through the normal ownership checks.
    if (!previous || !isDeepStrictEqual(input.target, previous.target)) this.validateTarget(input.target);
    if (input.kind === 'annotation' && (!input.target.rect || !['page', 'citation'].includes(input.target.kind))) throw new AppError('VALIDATION', '请先框选原页区域。');
    const resource: StudyResource = { ...input, id: previous?.id || randomUUID(), createdAt: previous?.createdAt || stamp(), updatedAt: stamp() };
    return this.put('resources', resource);
  }
  resources(query = '') {
    const needle = query.toLocaleLowerCase();
    return this.list<StudyResource>('resources').filter(r => `${r.title}\n${r.body}\n${r.tags.join(' ')}`.toLocaleLowerCase().includes(needle)).map(resource => {
      const target = resource.target; let sourceStatus: StudyResource['sourceStatus'] = 'available';
      if (target.kind === 'topic' && !this.topics().some(t => t.id === target.topicId)) sourceStatus = 'changed';
      if (target.kind === 'page' || target.kind === 'citation') {
        if (target.sha !== this.library.metadata.sha256) sourceStatus = 'changed';
        if (target.versionId) {
          if (target.versionKind === 'graph') {
            const filename = path.join(this.library.courseDir, 'knowledge-graphs/state.json');
            const graphs = existsSync(filename) ? JSON.parse(readFileSync(filename, 'utf8')).graphs as {id:string}[] : [];
            if (!graphs.some(g=>g.id===target.versionId)) sourceStatus = 'changed';
          } else if (!existsSync(path.join(this.library.courseDir,'content-reviews/versions',target.versionId+'.json'))) sourceStatus='changed';
        }
      }
      const sourceInfo: NonNullable<StudyResource['sourceInfo']> = {};
      const topic = target.kind === 'topic' ? this.topics().find(t => t.id === target.topicId) : undefined;
      if (topic) Object.assign(sourceInfo, { moduleId: topic.moduleId, chapter: topic.chapter, section: topic.section, topic: topic.name });
      if (target.kind === 'page' || target.kind === 'citation') {
        const module = this.library.modules.find(m => m.id === target.moduleId);
        if (module) Object.assign(sourceInfo, { moduleId: module.id, chapter: `${module.chapter} ${module.title}`, section: target.source?.section, printedPage: target.source?.printedPage || (target.page ? String(target.page - 20) : undefined) });
      }
      if (target.sessionId) {
        try {
          const session = this.store.getSession(target.sessionId), module = this.library.modules.find(m => m.id === session.moduleId);
          Object.assign(sourceInfo, { moduleId: session.moduleId, chapter: module ? `${module.chapter} ${module.title}` : undefined, section: session.section, topic: session.topic, sessionTitle: session.title });
        } catch { sourceStatus = 'deleted'; }
      }
      return { ...resource, sourceStatus, sourceInfo };
    });
  }
  deleteResource(id: string) { this.get('resources', id); this.remove('resources', id); return { ok: true }; }
  analysis(): StudyAnalysis {
    const learned = new Set(this.list<{id:string}>('learned').map(t=>t.id)), runs = this.list<StudyRun>('runs'), retestIds = new Set(runs.filter(r=>r.kind!=='practice').map(r=>r.quizId).filter(Boolean));
    const rows = this.store.db.prepare(`SELECT q.id,q.quiz_id,q.private_json,a.status,a.feedback,a.created_at,l.topic_id,l.graded_at,s.module_id,s.id AS session_id FROM questions q JOIN quizzes z ON z.id=q.quiz_id JOIN sessions s ON s.id=z.session_id LEFT JOIN attempts a ON a.question_id=q.id LEFT JOIN study_question_topics l ON l.question_id=q.id WHERE s.user_id=?`).all(this.uid) as Row[];
    const topics: TopicAnalysis[] = this.topics().map(topic => {
      const evidence = rows.filter(r=>r.topic_id===topic.id), first = {total:0,correct:0}, retest={total:0,correct:0}; let uncertain=0,pending=0,lastDate: string|undefined;
      for (const row of evidence) {
        if (!row.status) continue;
        const date = String(row.graded_at || row.created_at); if (!lastDate || date>lastDate) lastDate=date;
        if (row.status !== 'graded') { pending++; continue; }
        const feedback = JSON.parse(String(row.feedback)) as Feedback;
        if (feedback.verdict==='uncertain') { uncertain++; continue; }
        const stats = retestIds.has(String(row.quiz_id)) ? retest : first; stats.total++; if (feedback.verdict==='correct') stats.correct++;
      }
      const total=first.total+retest.total, correct=first.correct+retest.correct;
      return { topic, learned:learned.has(topic.id), first,retest,uncertain,pending,lastDate,evidence:total<3?'insufficient':correct/total<0.6?'weak':correct/total>=0.85 && retest.total>=2?'stable':'practicing' };
    });
    const unlinked=rows.filter(r=>!r.topic_id || !this.topics().some(t=>t.id===r.topic_id)).map(row=>({questionId:String(row.id),sessionId:String(row.session_id),moduleId:String(row.module_id),prompt:JSON.parse(String(row.private_json)).prompt as string,topic:JSON.parse(String(row.private_json)).topic as string}));
    const counts=new Map<string,number>(), byTopic=new Map<string,Record<string,number>>();
    const countCompletion=(date:string,topicId?:string)=>{
      counts.set(date,(counts.get(date)||0)+1);
      if(topicId){const day=byTopic.get(date)||{};day[topicId]=(day[topicId]||0)+1;byTopic.set(date,day);}
    };
    for(const task of this.list<StudyTask>('tasks').filter(t=>t.status==='done'&&t.completedDate)) countCompletion(task.completedDate!,task.topicId);
    // A plan practice is counted through its task; standalone retests count once through their run.
    for(const run of runs.filter(r=>r.status==='completed'&&!r.taskId&&r.completedDate)) countCompletion(run.completedDate!,run.topicId);
    return {topics,unlinked,trend:Array.from({length:14},(_,i)=>{const date=addDays(this.today(),i-13);return{date,completed:counts.get(date)||0,byTopic:byTopic.get(date)||{}};}),coverage:{learned:topics.filter(t=>t.learned).length,total:topics.length},sourceCount:rows.length};
  }
  private beforeDelete(ids: string[]) {
    if (!this.store.currentUserId) return;
    for(const id of ids) {
      this.store.getSession(id);
      if (this.list<StudyRun>('runs').some(run=>run.sessionId===id&&run.status==='generating')) throw new AppError('BUSY','所选记录正在生成复习题，请先停止或等待完成。',409);
      const questionIds=new Set(this.store.quizzes(id).flatMap(q=>q.questions.map(v=>v.id)));
      for(const run of this.list<StudyRun>('runs')) {
        if(run.sessionId===id) { this.remove('runs',run.id); if(run.topicId) { const review=this.list<StudyReview>('reviews').find(r=>r.id===run.topicId); if(review?.lastRunId===run.id) this.put('reviews',{...review,stage:0,due:addDays(this.today(),1),lastRunId:undefined}); } }
        else if(run.wrongId&&questionIds.has(run.wrongId)) this.put('runs',{...run,wrongId:undefined});
      }
      for(const qid of questionIds) this.remove('wrong',qid);
      for(const task of this.list<StudyTask>('tasks').filter(t=>t.sessionId===id)) this.remove('tasks',task.id);
    }
  }
}
