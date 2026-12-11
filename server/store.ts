import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Answer, Feedback, InquiryState, LearningSession, Message, Mode, PrivateQuestion, PublicQuestion, PublicQuiz, Source, Trace } from '../shared/types.ts';
import { AppError, dataDir } from './config.ts';
import { withholdThinking } from '../shared/thinking.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { backupBeforeAccounts, migrateAccountSchema, legacyOwner } from './account-schema.ts';
import { migrateStudySchema } from './study-schema.ts';
import { AchievementService } from './achievements.ts';
import { recordOverview } from './record-summary.ts';
import { buildExplorations, type ExplorationAnnotation } from '../shared/exploration.ts';

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();
const parse = <T>(value: unknown): T => JSON.parse(String(value));
export class LearningStore {
  readonly db: DatabaseSync;
  readonly achievements: AchievementService;
  private guestCleanup: ReturnType<typeof setInterval>;
  onGuestExpiry?: (id: string) => void;
  studyHooks?: { quiz: (sessionId: string, quizId: string) => void; grade: (questionId: string) => void; deleting: (ids: string[]) => void };
  private identity = new AsyncLocalStorage<string>();
  get currentUserId() { return this.identity.getStore(); }
  runAsUser<T>(userId: string, work: () => T): T { return this.identity.run(userId, work); }
  private get owner() { return this.currentUserId ?? legacyOwner(this.db) ?? null; }
  constructor(filename = path.join(dataDir, 'learning.sqlite')) {
    this.db = new DatabaseSync(filename);
    const existingAccounts = !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='account_users'").get();
    backupBeforeAccounts(this.db, filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, title TEXT NOT NULL, topic TEXT NOT NULL, mode TEXT NOT NULL, step INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), payload TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS quizzes(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), title TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS questions(id TEXT PRIMARY KEY, quiz_id TEXT NOT NULL REFERENCES quizzes(id), position INTEGER NOT NULL, private_json TEXT NOT NULL, UNIQUE(quiz_id,position));
      CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, question_id TEXT NOT NULL UNIQUE REFERENCES questions(id), original_answer TEXT NOT NULL, status TEXT NOT NULL, feedback TEXT, sources TEXT, trace TEXT, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, created_at);
    `);
    const columns = this.db.prepare('PRAGMA table_info(sessions)').all() as Row[];
    if (!columns.some(c => c.name === 'module_id'))
      this.db.exec("ALTER TABLE sessions ADD COLUMN module_id TEXT NOT NULL DEFAULT 'food-nutrients'");
    if (!columns.some(c => c.name === 'section')) this.db.exec('ALTER TABLE sessions ADD COLUMN section TEXT');
    if (!columns.some(c => c.name === 'inquiry_json')) this.db.exec('ALTER TABLE sessions ADD COLUMN inquiry_json TEXT');
    this.db.exec('CREATE TABLE IF NOT EXISTS visits(module_id TEXT NOT NULL, section TEXT NOT NULL, topic TEXT NOT NULL, viewed_at TEXT NOT NULL, PRIMARY KEY(module_id,section,topic))');
    migrateAccountSchema(this.db);
    this.db.exec(`CREATE TABLE IF NOT EXISTS exploration_annotations(
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, node_id TEXT NOT NULL,
      label TEXT NOT NULL, note TEXT NOT NULL, PRIMARY KEY(session_id,node_id))`);
    migrateStudySchema(this.db, filename, existingAccounts);
    this.achievements = new AchievementService(this);
    // A restarted process cannot still own an in-flight grading request.
    this.db.prepare("UPDATE attempts SET status='failed' WHERE status='grading'").run();
    this.purgeExpiredGuests();
    this.guestCleanup = setInterval(() => {
      try { this.purgeExpiredGuests(); } catch (error) { console.error('访客记录清理失败，将在下一轮重试。', error); }
    }, 60000);
    this.guestCleanup.unref();
  }
  close() { clearInterval(this.guestCleanup); this.db.close(); }
  purgeExpiredGuests(timestamp = Date.now()) {
    const expired = this.db.prepare('SELECT id FROM account_users WHERE guest_expires_at<=?').all(timestamp).map(row => String(row.id));
    if (!expired.length) return expired;
    // Expiry removes the entire identity, including in-progress attempts and study documents.
    // Unlike user-requested record deletion, it must not wait for a generation to finish.
    expired.forEach(id => this.onGuestExpiry?.(id));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of expired) {
        this.db.prepare('DELETE FROM attempts WHERE question_id IN (SELECT q.id FROM questions q JOIN quizzes z ON z.id=q.quiz_id JOIN sessions s ON s.id=z.session_id WHERE s.user_id=?)').run(id);
        this.db.prepare('DELETE FROM questions WHERE quiz_id IN (SELECT z.id FROM quizzes z JOIN sessions s ON s.id=z.session_id WHERE s.user_id=?)').run(id);
        this.db.prepare('DELETE FROM quizzes WHERE session_id IN (SELECT id FROM sessions WHERE user_id=?)').run(id);
        this.db.prepare('DELETE FROM messages WHERE session_id IN (SELECT id FROM sessions WHERE user_id=?)').run(id);
        this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
        this.db.prepare('DELETE FROM assistant_messages WHERE session_id IN (SELECT id FROM assistant_sessions WHERE user_id=?)').run(id);
        this.db.prepare('DELETE FROM assistant_sessions WHERE user_id=?').run(id);
        for (const table of ['study_documents', 'visits', 'account_sessions'])
          this.db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(id);
        this.db.prepare('DELETE FROM account_users WHERE id=?').run(id);
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return expired;
  }
  visit(moduleId: string, section: string, topic: string) {
    this.db.prepare('INSERT INTO visits(user_id,module_id,section,topic,viewed_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,module_id,section,topic) DO UPDATE SET viewed_at=excluded.viewed_at').run(this.owner ?? '', moduleId, section, topic, now());
  }
  visits() { return (this.db.prepare('SELECT * FROM visits WHERE (? IS NULL OR user_id=?)').all(this.currentUserId ?? null, this.currentUserId ?? null) as Row[]).map(r => ({ moduleId: String(r.module_id), section: String(r.section), topic: String(r.topic), viewedAt: String(r.viewed_at) })); }
  listSessions(): LearningSession[] {
    return (this.db.prepare('SELECT * FROM sessions WHERE (? IS NULL OR user_id=?) ORDER BY updated_at DESC, rowid DESC').all(this.currentUserId ?? null, this.currentUserId ?? null) as Row[]).map(this.toSession);
  }
  recordSessions(): LearningSession[] {
    const messages = this.db.prepare('SELECT payload FROM messages WHERE session_id=? ORDER BY rowid');
    return this.listSessions().map(session => {
      const quizzes = this.quizzes(session.id);
      const overview = recordOverview((messages.all(session.id) as Row[]).map(row => parse<Message>(row.payload)), quizzes);
      const practice = overview.practice;
      return { ...session, overview, unfinished: practice.unanswered + practice.grading + practice.pending + practice.failed };
    });
  }
  searchSessionIds(query: string): string[] {
    // Search only visible conversation text, never private answers, traces or citations.
    const matches = this.db.prepare(`SELECT s.id FROM sessions s WHERE (? IS NULL OR s.user_id=?) AND (instr(lower(s.title),lower(?)) > 0 OR EXISTS (
      SELECT 1 FROM messages m WHERE m.session_id=s.id AND (
        instr(lower(COALESCE(json_extract(m.payload,'$.text'),'')),lower(?)) > 0 OR
        instr(lower(COALESCE(json_extract(m.payload,'$.answer.title'),'') || ' ' || COALESCE(json_extract(m.payload,'$.answer.notice'),'') || ' ' || COALESCE(json_extract(m.payload,'$.answer.checkQuestion'),'')),lower(?)) > 0 OR
        EXISTS (SELECT 1 FROM json_each(m.payload,'$.answer.blocks') b WHERE instr(lower(COALESCE(json_extract(b.value,'$.heading'),'') || ' ' || COALESCE(json_extract(b.value,'$.text'),'')),lower(?)) > 0)
      )))`).all(this.currentUserId ?? null, this.currentUserId ?? null, query, query, query, query) as Row[];
    return matches.map(row => String(row.id));
  }
  renameSession(id: string, title: string) {
    this.getSession(id);
    // Renaming must not change learning activity timestamps or record order.
    this.db.prepare('UPDATE sessions SET title=? WHERE id=?').run(title, id);
    return this.getSession(id);
  }
  deletionPreview(ids: string[]) {
    const sessions = ids.map(id => this.getSession(id));
    const counts = { messages: 0, quizzes: 0, questions: 0, attempts: 0, wrong: 0 };
    for (const id of ids) {
      counts.messages += Number((this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE session_id=?').get(id) as Row).n);
      const quizzes = this.quizzes(id);
      counts.quizzes += quizzes.length;
      counts.questions += quizzes.reduce((sum, quiz) => sum + quiz.questions.length, 0);
      const progress = this.progress(id);
      counts.attempts += progress.answered; counts.wrong += progress.wrong;
    }
    return { sessions, ...counts };
  }
  deleteSessions(ids: string[]) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) {
        this.getSession(id);
        const grading = this.db.prepare("SELECT 1 FROM attempts a JOIN questions q ON q.id=a.question_id JOIN quizzes z ON z.id=q.quiz_id WHERE z.session_id=? AND a.status='grading' LIMIT 1").get(id);
        if (grading) throw new AppError('BUSY', '所选记录正在评分，请完成后再删除。', 409);
      }
      for (const id of ids) {
        this.studyHooks?.deleting([id]);
        this.db.prepare('DELETE FROM attempts WHERE question_id IN (SELECT q.id FROM questions q JOIN quizzes z ON z.id=q.quiz_id WHERE z.session_id=?)').run(id);
        this.db.prepare('DELETE FROM questions WHERE quiz_id IN (SELECT id FROM quizzes WHERE session_id=?)').run(id);
        this.db.prepare('DELETE FROM quizzes WHERE session_id=?').run(id);
        this.db.prepare('DELETE FROM messages WHERE session_id=?').run(id);
        this.db.prepare('DELETE FROM sessions WHERE id=?').run(id);
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return { deletedIds: ids };
  }
  private toSession(row: Row): LearningSession {
    return { id: String(row.id), title: String(row.title), topic: String(row.topic), mode: row.mode as Mode,
      step: Number(row.step), moduleId: String(row.module_id), ...(row.section ? { section: String(row.section) } : {}),
      ...(row.inquiry_json ? { inquiry: parse<InquiryState>(row.inquiry_json) } : {}), createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
  }
  createSession(topic = '蛋白质', mode: Mode = 'course-qa', moduleId = 'food-nutrients', section?: string) {
    const id = randomUUID(), stamp = now();
    this.db.prepare('INSERT INTO sessions(id,title,topic,mode,step,created_at,updated_at,module_id,user_id) VALUES(?,?,?,?,?,?,?,?,?)').run(id, `${topic}的学习`, topic, mode, 0, stamp, stamp, moduleId, this.owner);
    if (section) this.db.prepare('UPDATE sessions SET section=? WHERE id=?').run(section, id);
    return this.getSession(id);
  }
  getSession(id: string) {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as Row | undefined;
    if (!row || (this.currentUserId && row.user_id !== this.currentUserId)) throw new AppError('NOT_FOUND', '学习记录不存在。', 404);
    return this.toSession(row);
  }
  updateSession(id: string, mode: Mode, step?: number) {
    this.getSession(id);
    this.db.prepare('UPDATE sessions SET mode=?, step=COALESCE(?,step), updated_at=? WHERE id=?').run(mode, step ?? null, now(), id);
  }
  messages(id: string): Message[] {
    this.getSession(id);
    const complete = new Set(this.quizzes(id).filter(quiz => quiz.questions.length && quiz.questions.every(q => q.status === 'graded')).map(quiz => quiz.id));
    return (this.db.prepare('SELECT payload FROM messages WHERE session_id=? ORDER BY rowid').all(id) as Row[]).map(r => {
      const message = parse<Message>(r.payload);
      if (message.trace && (message.mode === 'socratic' || (message.mode === 'self-test' && (!message.quizId || !complete.has(message.quizId)))))
        return { ...message, trace: withholdThinking(message.trace) };
      return message;
    });
  }
  addMessage(sessionId: string, message: Omit<Message, 'id' | 'createdAt'>) {
    this.getSession(sessionId);
    const item: Message = { ...message, id: randomUUID(), createdAt: now() };
    this.db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run(item.id, sessionId, JSON.stringify(item), item.createdAt);
    this.db.prepare('UPDATE sessions SET updated_at=? WHERE id=?').run(item.createdAt, sessionId);
    return item;
  }
  saveInquiryTurn(sessionId: string, message: Omit<Message, 'id' | 'createdAt'>, state: InquiryState | undefined) {
    this.getSession(sessionId);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.addMessage(sessionId, message);
      this.updateSession(sessionId, 'socratic');
      if (state) this.db.prepare('UPDATE sessions SET inquiry_json=? WHERE id=?').run(JSON.stringify(state), sessionId);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  createQuiz(sessionId: string, title: string, questions: PrivateQuestion[]) {
    this.getSession(sessionId);
    const id = randomUUID();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO quizzes VALUES(?,?,?,?)').run(id, sessionId, title, now());
      questions.forEach((q, index) => this.db.prepare('INSERT INTO questions VALUES(?,?,?,?)').run(randomUUID(), id, index + 1, JSON.stringify(q)));
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    this.studyHooks?.quiz(sessionId, id);
    return id;
  }
  quizzes(sessionId: string): PublicQuiz[] {
    this.getSession(sessionId);
    return (this.db.prepare('SELECT * FROM quizzes WHERE session_id=? ORDER BY rowid').all(sessionId) as Row[]).map(q => {
      const questions = this.db.prepare('SELECT q.*, a.original_answer, a.status, a.feedback, a.sources, a.trace FROM questions q LEFT JOIN attempts a ON q.id=a.question_id WHERE q.quiz_id=? ORDER BY q.position').all(String(q.id)) as Row[];
      return { id: String(q.id), title: String(q.title), createdAt: String(q.created_at), questions: questions.map(row => {
        const privateQ = parse<PrivateQuestion>(row.private_json);
        const publicQ: PublicQuestion = { id: String(row.id), position: Number(row.position), type: privateQ.type,
          topic: privateQ.topic, prompt: privateQ.prompt, options: privateQ.options,
          status: (row.status || 'unanswered') as PublicQuestion['status'] };
        if (row.original_answer !== null) publicQ.submittedAnswer = String(row.original_answer);
        if (row.trace) publicQ.trace = parse<Trace>(row.trace);
        if (row.status === 'graded') {
          publicQ.feedback = parse<Feedback>(row.feedback); publicQ.sources = parse<Source[]>(row.sources);
          publicQ.trace = parse<Trace>(row.trace);
          publicQ.expectedAnswer = privateQ.answer; publicQ.explanation = privateQ.explanation;
        }
        return publicQ;
      }) };
    });
  }
  getQuestion(questionId: string) {
    const row = this.db.prepare('SELECT q.*, z.session_id FROM questions q JOIN quizzes z ON z.id=q.quiz_id WHERE q.id=?').get(questionId) as Row | undefined;
    if (!row) throw new AppError('NOT_FOUND', '题目不存在。', 404);
    this.getSession(String(row.session_id));
    return { id: String(row.id), sessionId: String(row.session_id), quizId: String(row.quiz_id), position: Number(row.position), question: parse<PrivateQuestion>(row.private_json) };
  }
  beginAttempt(questionId: string, answer: string) {
    const q = this.getQuestion(questionId);
    const existing = this.attempt(questionId);
    if (existing) {
      if (existing.original_answer !== answer) throw new AppError('IMMUTABLE_ANSWER', '原始作答已保存，请保留首次回答。复测会创建新题。', 409);
      if (existing.status === 'graded') return { alreadyGraded: true, ...q };
      if (existing.status === 'grading') throw new AppError('BUSY', '这道题正在评分，请稍候。', 409);
    }
    const previous = this.db.prepare("SELECT COUNT(*) AS n FROM questions q LEFT JOIN attempts a ON q.id=a.question_id WHERE q.quiz_id=? AND q.position<? AND COALESCE(a.status,'unanswered')!='graded'").get(q.quizId, q.position) as Row;
    if (Number(previous.n)) throw new AppError('QUESTION_ORDER', '请先完成前一道题。', 409);
    if (!existing) this.db.prepare("INSERT INTO attempts(id,question_id,original_answer,status,created_at) VALUES(?,?,?,'grading',?)").run(randomUUID(), questionId, answer, now());
    else this.db.prepare("UPDATE attempts SET status='grading' WHERE question_id=?").run(questionId);
    return { alreadyGraded: false, ...q };
  }
  attempt(questionId: string) {
    this.getQuestion(questionId);
    return this.db.prepare('SELECT * FROM attempts WHERE question_id=?').get(questionId) as Row | undefined;
  }
  completeAttempt(questionId: string, feedback: Feedback, sources: Source[], trace: Trace) {
    const question = this.getQuestion(questionId);
    if (this.currentUserId) this.achievements.initialize();
    this.db.exec('SAVEPOINT finish_attempt');
    try {
      this.db.prepare("UPDATE attempts SET status='graded',feedback=?,sources=?,trace=? WHERE question_id=? AND status='grading'")
        .run(JSON.stringify(feedback), JSON.stringify(sources), JSON.stringify(trace), questionId);
      this.studyHooks?.grade(questionId);
      if (this.currentUserId) this.achievements.quizCompleted(question.quizId);
      this.db.exec('RELEASE finish_attempt');
    } catch (error) { this.db.exec('ROLLBACK TO finish_attempt; RELEASE finish_attempt'); throw error; }
  }
  failAttempt(questionId: string, trace?: Trace) {
    this.getQuestion(questionId);
    this.db.prepare("UPDATE attempts SET status='failed',trace=COALESCE(?,trace) WHERE question_id=? AND status='grading'").run(trace ? JSON.stringify(trace) : null, questionId);
  }
  progress(sessionId?: string) {
    if (sessionId) this.getSession(sessionId);
    const attempts = this.db.prepare(`SELECT a.status,a.feedback FROM attempts a JOIN questions q ON q.id=a.question_id
      JOIN quizzes z ON z.id=q.quiz_id JOIN sessions s ON s.id=z.session_id
      WHERE (? IS NULL OR z.session_id=?) AND (? IS NULL OR s.user_id=?)`)
      .all(sessionId ?? null, sessionId ?? null, this.currentUserId ?? null, this.currentUserId ?? null) as Row[];
    const graded = attempts.filter(a => a.status === 'graded');
    return { answered: attempts.length, graded: graded.length, correct: graded.filter(a => parse<Feedback>(a.feedback).verdict === 'correct').length,
      wrong: graded.filter(a => ['incorrect', 'partial'].includes(parse<Feedback>(a.feedback).verdict)).length,
      pending: attempts.filter(a => a.status !== 'graded').length,
      sessions: sessionId ? [this.getSession(sessionId)] : this.listSessions() };
  }
  wrongQuestions() {
    return this.listSessions().flatMap(session => this.quizzes(session.id).flatMap(quiz => quiz.questions
      .filter(q => q.feedback && ['partial', 'incorrect'].includes(q.feedback.verdict))
      .map(question => ({ sessionId: session.id, sessionTitle: session.title, moduleId: session.moduleId, quizId: quiz.id, question }))));
  }
  detail(id: string) {
    const session = this.getSession(id), messages = this.messages(id);
    const annotations = this.db.prepare('SELECT node_id,label,note FROM exploration_annotations WHERE session_id=?').all(id)
      .map(row => ({ nodeId: String(row.node_id), label: String(row.label), note: String(row.note) }));
    const explorations = buildExplorations(session, messages, annotations);
    return { session, messages, quizzes: this.quizzes(id), ...(explorations.length ? { explorations } : {}) };
  }
  explorations() {
    return this.listSessions().flatMap(session => (this.detail(session.id).explorations || []).map(({ nodes, edges: _edges, ...graph }) => ({ ...graph, nodeCount: nodes.filter(n => !['goal', 'question'].includes(n.kind)).length })))
      .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  annotateExploration(id: string, annotation: ExplorationAnnotation) {
    const detail = this.detail(id);
    if (!detail.explorations?.some(graph => graph.nodes.some(n => n.id === annotation.nodeId))) throw new AppError('NOT_FOUND', '探索节点不存在。', 404);
    this.db.prepare('INSERT INTO exploration_annotations(session_id,node_id,label,note) VALUES(?,?,?,?) ON CONFLICT(session_id,node_id) DO UPDATE SET label=excluded.label,note=excluded.note')
      .run(id, annotation.nodeId, annotation.label, annotation.note);
    return this.detail(id);
  }
}
