import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';
import { Accounts } from '../server/accounts.ts';
import { CourseAgent, type AgentResult } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import type { z } from 'zod';
import type { Mode, PrivateQuestion, RunOptions } from '../shared/types.ts';
import type { Account } from '../shared/accounts.ts';
import type { AssistantRunner } from '../server/assistant-agent.ts';

const owner = { username: 'admin_29', password: 'admin-password-29', displayName: '管理员' };
const alice = { username: 'alice_29', password: 'alice-password-29', displayName: '同学甲' };
const bob = { username: 'bob_29', password: 'bob-password-29', displayName: '同学乙' };
const question: PrivateQuestion = { type: 'short', topic: '蛋白质', prompt: '解释蛋白质的基本单位', answer: '氨基酸', rubric: ['氨基酸'], explanation: '教材定义', citations: [] };

async function fixture(store = new LearningStore(':memory:'), assistant?: AssistantRunner, suppliedAgent?: CourseAgent) {
  const library = new EvidenceLibrary();
  class OfflineAgent extends CourseAgent {
    override async run<T>(mode: Mode, _id: string, _task: string, schema: z.ZodType<T>): Promise<AgentResult<T>> {
      return { output: schema.parse({ kind: 'answer', title: '测试学习回复', insufficient: true, notice: '隔离测试，不调用模型。', blocks: [] }), sources: [], trace: { skill: mode, tools: [], evidenceIds: [], durationMs: 1 } };
    }
  }
  const instance = createApp(store, library, suppliedAgent || new OfflineAgent(library, store), undefined, undefined, undefined, undefined, assistant);
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function request(url: string, data?: unknown, cookie = '', headers = {}) {
    return fetch(base + url, { method: data === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
  }
  async function sign(url: 'setup' | 'register' | 'login' | 'guest', value: unknown) {
    const response = await request('/api/auth/' + url, value); assert.ok(response.ok, await response.clone().text());
    const body = await response.json();
    const cookie = response.headers.getSetCookie().find(v => /^mindsprout_account=[\w-]{43};/.test(v))!.split(';')[0];
    return { user: body.user as Account, cookie };
  }
  return { ...instance, base, request, sign, async close() { instance.speech.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); } };
}

test('访客暗号仅在初始化后可用，严格校验且支持前后空格；账号独立并拥有普通学习权限', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.request('/api/auth/guest', { passphrase: '神奇四侠' })).status, 409);
    const admin = await f.sign('setup', owner);
    for (const body of [{ passphrase: '错误暗号' }, { passphrase: '神奇四侠', role: 'admin' }, {}, { passphrase: '   ' }]) {
      const response = await f.request('/api/auth/guest', body);
      assert.ok([400, 401].includes(response.status)); assert.equal(response.headers.getSetCookie().length, 0);
    }
    assert.equal(f.accounts.list().length, 1);
    const [a, b] = await Promise.all([f.sign('guest', { passphrase: ' \n神奇四侠\t ' }), f.sign('guest', { passphrase: '神奇四侠' })]);
    assert.notEqual(a.user.id, b.user.id); assert.equal(a.user.role, 'user'); assert.equal(a.user.mustChangePassword, false);
    assert.equal(a.user.guestExpiresAt! - Date.parse(a.user.createdAt), 7 * 86400000);
    assert.equal(JSON.stringify(a.user).includes('password'), false);
    const response = await f.request('/api/auth/session', undefined, a.cookie);
    assert.equal((await response.json()).user.id, a.user.id);
    const record = await (await f.request('/api/sessions', { moduleId: 'chapter-01', topic: '访客的学习记录' }, a.cookie)).json();
    assert.equal((await f.request(`/api/sessions/${record.session.id}/messages`, { message: '帮我理解本章内容' }, a.cookie)).status, 200);
    assert.equal((await f.request(`/api/sessions/${record.session.id}`, undefined, b.cookie)).status, 404);
    assert.equal((await f.request(`/api/sessions/${record.session.id}`, undefined, admin.cookie)).status, 404);
    assert.deepEqual((await (await f.request('/api/dashboard', undefined, b.cookie)).json()).sessions, []);
    assert.equal((await f.request('/api/assistant/sessions', {}, a.cookie)).status, 201);
    assert.equal((await f.request('/api/course', undefined, a.cookie)).status, 200);
    assert.equal((await f.request('/api/admin/users', undefined, a.cookie)).status, 403);
    assert.equal((await f.request('/api/knowledge-graphs/chapter-01', {}, a.cookie)).status, 403);
    assert.equal((await f.request('/api/auth/password', { currentPassword: '神奇四侠', newPassword: 'guest-new-password' }, a.cookie)).status, 403);
    assert.equal((await f.request(`/api/admin/users/${a.user.id}/password`, { password: 'temporary-guest-password' }, admin.cookie)).status, 403);
    assert.equal((await f.request('/api/auth/login', { username: a.user.username, password: '神奇四侠' })).status, 401);
    assert.equal((await f.request('/api/auth/profile', { displayName: '体验同学' }, a.cookie)).status, 200);
    assert.equal(f.accounts.get(a.user.id).guestExpiresAt, a.user.guestExpiresAt);
    const token = f.accounts.issue(a.user.id);
    assert.equal(f.accounts.session(token)?.expiresAt, a.user.guestExpiresAt);
    assert.equal((await f.request('/api/auth/logout', {}, a.cookie)).status, 200);
    assert.equal((await f.request('/api/dashboard', undefined, a.cookie)).status, 401);
    const next = await f.sign('guest', { passphrase: '神奇四侠' });
    assert.notEqual(next.user.id, a.user.id);
    assert.equal((await f.request(`/api/sessions/${record.session.id}`, undefined, next.cookie)).status, 404);
    assert.equal(f.store.db.prepare('SELECT user_id FROM sessions WHERE id=?').get(record.session.id)!.user_id, a.user.id);
    assert.equal(f.accounts.get(a.user.id).guestExpiresAt, a.user.guestExpiresAt);
  } finally { await f.close(); }
});

test('访客到期立即失效，清理撤销生成并原子删除所有个人记录，保留其他账号及共享数据', async () => {
  const f = await fixture();
  try {
    const admin = await f.sign('setup', owner), member = await f.sign('register', alice);
    const guest = await f.sign('guest', { passphrase: '神奇四侠' }), other = await f.sign('guest', { passphrase: '神奇四侠' });
    const db = f.store.db;
    for (const person of [admin, member, guest, other]) {
      f.store.runAsUser(person.user.id, () => {
        const session = f.store.createSession('清理验证', 'self-test', 'chapter-01');
        f.store.addMessage(session.id, { role: 'user', mode: 'self-test', text: '保留作答' });
        f.store.createQuiz(session.id, '清理自测', [question]);
        const quiz = f.store.quizzes(session.id)[0], qid = quiz.questions[0].id;
        f.store.beginAttempt(qid, '氨基酸');
        db.prepare('INSERT INTO study_session_topics VALUES(?,?)').run(session.id, 'test-topic');
        db.prepare('INSERT INTO study_question_topics VALUES(?,?,?)').run(qid, 'test-topic', null);
        db.prepare('INSERT INTO study_documents VALUES(?,?,?,?,?)').run(person.user.id, 'runs', randomUUID(), JSON.stringify({ status: 'generating', sessionId: session.id }), new Date().toISOString());
        f.store.visit('chapter-01', '', '清理验证');
      });
      const chat = await (await f.request('/api/assistant/sessions', {}, person.cookie)).json();
      db.prepare('INSERT INTO assistant_messages VALUES(?,?,?)').run(randomUUID(), chat.id, JSON.stringify({ role: 'user', text: '清理聊天' }));
    }
    assert.deepEqual(f.store.purgeExpiredGuests(), []);
    const expiredRun = new AbortController(), otherRun = new AbortController();
    const untrack = f.accounts.track(guest.user.id, expiredRun), untrackOther = f.accounts.track(other.user.id, otherRun);
    db.prepare('UPDATE account_users SET guest_expires_at=? WHERE id=?').run(Date.now() - 1, guest.user.id);
    assert.equal((await f.request('/api/dashboard', undefined, guest.cookie)).status, 401);
    assert.equal((await (await f.request('/api/auth/session', undefined, guest.cookie)).json()).authenticated, false);
    assert.throws(() => f.accounts.issue(guest.user.id), /到期/);
    assert.deepEqual(f.store.purgeExpiredGuests(), [guest.user.id]);
    assert.equal(expiredRun.signal.aborted, true); assert.equal(otherRun.signal.aborted, false);
    untrack(); untrackOther();
    for (const table of ['account_users', 'sessions', 'messages', 'quizzes', 'questions', 'attempts', 'assistant_sessions', 'assistant_messages', 'visits', 'study_documents', 'study_session_topics', 'study_question_topics'])
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n, 3, table);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_sessions WHERE user_id=?').get(guest.user.id)!.n, 0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
    for (const person of [admin, member, other]) {
      const response = await f.request('/api/course', undefined, person.cookie);
      assert.equal(response.status, 200);
      // Finish compressed response streams before closing the DB and mocking timers in the next test.
      await response.arrayBuffer();
    }
    assert.deepEqual(f.store.purgeExpiredGuests(), []);
  } finally { await f.close(); }
});

test('无请求时定时清理过期访客', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const store = new LearningStore(':memory:'), accounts = new Accounts(store.db);
  try {
    await accounts.initializeAdmin(owner);
    const guest = accounts.createGuest();
    store.db.prepare('UPDATE account_users SET guest_expires_at=? WHERE id=?').run(Date.now() - 1, guest.id);
    context.mock.timers.tick(60000);
    assert.throws(() => accounts.get(guest.id), /不存在/);
    assert.equal(accounts.list().length, 1);
  } finally { store.close(); }
});

test('旧账号表平滑增加访客字段；重启自动清理过期访客并保留正常账号的登录和数据', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mindsprout-guests-')), filename = path.join(directory, 'learning.sqlite');
  let store = new LearningStore(filename);
  try {
    let accounts = new Accounts(store.db);
    const admin = await accounts.initializeAdmin(owner), token = accounts.issue(admin.id);
    const session = store.runAsUser(admin.id, () => store.createSession('正常账号的数据'));
    // Model a database created by the previous release, which lacks guest metadata.
    store.db.exec('DROP INDEX account_users_guest_expiry; ALTER TABLE account_users DROP COLUMN guest_expires_at');
    store.close(); store = new LearningStore(filename); accounts = new Accounts(store.db);
    assert.equal(accounts.session(token)?.user.id, admin.id);
    assert.equal(accounts.get(admin.id).guestExpiresAt, undefined);
    const guest = accounts.createGuest(); accounts.issue(guest.id);
    const guestSession = store.runAsUser(guest.id, () => store.createSession('到期的数据'));
    store.db.prepare('UPDATE account_users SET guest_expires_at=? WHERE id=?').run(Date.now() - 1, guest.id);
    store.close(); store = new LearningStore(filename); accounts = new Accounts(store.db);
    assert.throws(() => accounts.get(guest.id), /不存在/);
    assert.throws(() => store.getSession(guestSession.id), /不存在/);
    assert.equal(store.getSession(session.id).id, session.id);
    assert.equal(accounts.session(token)?.user.id, admin.id);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('注册不可提升权限；用户名不区分大小写，账号资料不暴露哈希，管理员也只能访问自己的学习记录', async () => {
  const f = await fixture();
  try {
    const admin = await f.sign('setup', owner);
    assert.equal((await f.request('/api/auth/register', { ...alice, role: 'admin' })).status, 400);
    const a = await f.sign('register', alice), b = await f.sign('register', bob);
    assert.equal(a.user.role, 'user'); assert.equal(b.user.role, 'user');
    assert.equal((await f.request('/api/auth/register', { ...alice, username: 'ALICE_29' })).status, 409);
    assert.equal((await f.request('/api/admin/users', undefined, a.cookie)).status, 403);
    const listing = await (await f.request('/api/admin/users', undefined, admin.cookie)).json();
    assert.equal(listing.users.length, 3); assert.equal(JSON.stringify(listing).includes('password_hash'), false);
    assert.equal((await f.request('/api/auth/profile', { displayName: '新昵称', role: 'admin' }, a.cookie)).status, 400);
    const updated = await (await f.request('/api/auth/profile', { displayName: ' 新昵称 ' }, a.cookie)).json();
    assert.equal(updated.user.displayName, '新昵称');
    const record = await (await f.request('/api/sessions', { topic: '甲的私有学习' }, a.cookie)).json();
    assert.equal((await f.request(`/api/sessions/${record.session.id}`, undefined, admin.cookie)).status, 404);
    assert.equal((await f.request('/api/sessions', {}, b.cookie, { 'X-MindSprout-User': a.user.id })).status, 401);
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 1);
    assert.equal((await f.request('/api/auth/logout', {}, b.cookie, { 'X-MindSprout-User': a.user.id })).status, 401);
    assert.equal((await f.request('/api/dashboard', undefined, b.cookie)).status, 200);
    const stored = f.store.db.prepare('SELECT password_hash FROM account_users WHERE id=?').get(a.user.id)!;
    assert.match(String(stored.password_hash), /^scrypt:/); assert.equal(String(stored.password_hash).includes(alice.password), false);
  } finally { await f.close(); }
});

test('所有个人数据读写、搜索、统计、作答、语音和小芽接口拒绝跨账号访问，批量删除保持原子性', async () => {
  const f = await fixture();
  try {
    await f.sign('setup', owner); const a = await f.sign('register', alice), b = await f.sign('register', bob);
    const own = await (await f.request('/api/sessions', { topic: '甲私有关键词' }, a.cookie)).json();
    const other = await (await f.request('/api/sessions', { topic: '乙的记录' }, b.cookie)).json();
    const id = own.session.id;
    const { q, message } = f.store.runAsUser(a.user.id, () => {
      const message = f.store.addMessage(id, { role: 'assistant', mode: 'course-qa', text: '甲的私有回答', answer: { kind: 'answer', title: '私有讲解', insufficient: false, blocks: [{ heading: '定义', text: '这是甲的教材学习回复。', citations: [] }] } });
      f.store.createQuiz(id, '甲的自测', [question]);
      const q = f.store.quizzes(id)[0].questions[0];
      f.store.beginAttempt(q.id, '不知道');
      f.store.completeAttempt(q.id, { kind: 'feedback', verdict: 'incorrect', score: 0, blocks: [], possibleCause: '', followUp: '', nextPractice: '' }, [], { skill: 'error-diagnosis', tools: [], evidenceIds: [], durationMs: 1 });
      return { q, message };
    });
    const chat = await (await f.request('/api/assistant/sessions', {}, a.cookie)).json();
    const urls: [string, unknown?][] = [
      [`/api/sessions/${id}`], [`/api/sessions/${id}/rename`, { title: '越权重命名' }],
      ['/api/sessions/deletion-preview', { ids: [other.session.id, id] }], ['/api/sessions/delete', { ids: [other.session.id, id] }],
      [`/api/sessions/${id}/messages`, { message: '越权提问' }], [`/api/questions/${q.id}/answer`, { answer: '氨基酸' }],
      [`/api/sessions/${id}/speech`, { target: { kind: 'message', id: message.id } }],
      [`/api/sessions/${id}/speech/audio`, { target: { kind: 'message', id: message.id }, part: 0 }],
      [`/api/assistant/sessions/${chat.id}`], [`/api/assistant/sessions/${chat.id}/clear`, {}],
      [`/api/assistant/sessions/${chat.id}/stop`, {}], [`/api/assistant/sessions/${chat.id}/messages`, { message: '越权消息' }],
    ];
    for (const [url, body] of urls) assert.equal((await f.request(url, body, b.cookie)).status, 404, url);
    assert.equal((await f.request(`/api/sessions/${other.session.id}`, undefined, b.cookie)).status, 200);
    const dashboard = await (await f.request('/api/dashboard', undefined, b.cookie)).json();
    assert.deepEqual(dashboard.sessions.map((s: { id: string }) => s.id), [other.session.id]); assert.equal(dashboard.stats.answered, 0);
    assert.deepEqual(await (await f.request('/api/wrong-questions', undefined, b.cookie)).json(), []);
    assert.deepEqual((await (await f.request('/api/sessions/search?q=' + encodeURIComponent('甲私有关键词'), undefined, b.cookie)).json()).ids, []);
    assert.equal((await (await f.request('/api/assistant/sessions/latest', undefined, b.cookie)).json()), null);
    await f.request('/api/workbench/visits', { moduleId: 'chapter-01', topic: '甲浏览', section: '' }, a.cookie);
    await f.request('/api/workbench/visits', { moduleId: 'chapter-01', topic: '甲浏览', section: '' }, b.cookie);
    assert.equal(f.store.runAsUser(a.user.id, () => f.store.visits().length), 1); assert.equal(f.store.runAsUser(b.user.id, () => f.store.visits().length), 1);
    const book = await (await f.request('/api/workbench', undefined, b.cookie)).json();
    assert.equal(book.chapters.reduce((n: number, c: { answered: number }) => n + c.answered, 0), 0);
    assert.equal((await f.request(`/api/sessions/${id}/speech`, { target: { kind: 'message', id: message.id } }, a.cookie)).status, 200);
    // Concurrent awaits preserve separate identity contexts throughout model callbacks.
    const values = await Promise.all([a, b].map(user => f.store.runAsUser(user.user.id, async () => { await new Promise(resolve => setTimeout(resolve, 5)); return f.store.listSessions().map(s => s.id); })));
    assert.deepEqual(values, [[id], [other.session.id]]);
  } finally { await f.close(); }
});

test('共享课程可阅读，普通用户无法通过按钮接口或自然语言修改教材、复核和图谱', async () => {
  const f = await fixture();
  try {
    const admin = await f.sign('setup', owner); const a = await f.sign('register', alice);
    for (const url of ['/api/course', '/api/catalog', '/api/knowledge-graphs/chapter-01'])
      assert.equal((await f.request(url, undefined, a.cookie)).status, 200, url);
    const reviewUrls = ['/api/content-reviews', '/api/content-reviews/pages/21',
      `/api/content-reviews/versions/${randomUUID()}`, `/api/content-reviews/versions/${randomUUID()}/pages/21.png`];
    for (const url of reviewUrls) {
      assert.equal((await f.request(url, undefined, a.cookie)).status, 403, url);
      assert.equal((await f.request(url)).status, 401, url);
    }
    assert.equal((await f.request('/api/content-reviews', undefined, admin.cookie)).status, 200);
    assert.equal((await f.request('/api/content-reviews/pages/21', undefined, admin.cookie)).status, 200);
    for (const [url, body] of [
      ['/api/imports', { moduleIds: ['chapter-01'] }], ['/api/content-reviews', { pdfPages: [21] }],
      ['/api/content-reviews/pause', {}], ['/api/knowledge-graphs/chapter-01', {}],
    ] as const) assert.equal((await f.request(url, body, a.cookie)).status, 403, url);
    const record = await (await f.request('/api/sessions', { moduleId: 'chapter-01' }, a.cookie)).json();
    assert.equal((await f.request(`/api/sessions/${record.session.id}/messages`, { message: '生成本章知识图谱' }, a.cookie)).status, 403);
    assert.equal((await f.request(`/api/sessions/${record.session.id}/messages`, { message: '帮我理解本章内容' }, a.cookie)).status, 200);
  } finally { await f.close(); }
});

test('重置密码强制改密并撤销旧会话；停用保留记录、拒绝登录；恢复后重新登录', async () => {
  const f = await fixture();
  try {
    const admin = await f.sign('setup', owner), a = await f.sign('register', alice);
    const record = await (await f.request('/api/sessions', { topic: '保留记录' }, a.cookie)).json();
    assert.equal((await f.request(`/api/admin/users/${admin.user.id}/status`, { disabled: true }, admin.cookie)).status, 403);
    assert.equal((await f.request(`/api/admin/users/${admin.user.id}/password`, { password: 'temporary-29' }, admin.cookie)).status, 403);
    assert.equal((await f.request(`/api/admin/users/${a.user.id}/password`, { password: 'temporary-29' }, admin.cookie)).status, 200);
    assert.equal((await f.request('/api/dashboard', undefined, a.cookie)).status, 401);
    const temporary = await f.sign('login', { username: alice.username, password: 'temporary-29' });
    assert.equal(temporary.user.mustChangePassword, true);
    assert.equal((await f.request('/api/dashboard', undefined, temporary.cookie)).status, 403);
    assert.equal((await f.request('/api/auth/password', { currentPassword: 'temporary-29', newPassword: 'temporary-29' }, temporary.cookie)).status, 400);
    assert.equal((await f.request('/api/auth/password', { currentPassword: 'wrong', newPassword: 'personal-new-29' }, temporary.cookie)).status, 400);
    const changed = await f.request('/api/auth/password', { currentPassword: 'temporary-29', newPassword: 'personal-new-29' }, temporary.cookie);
    assert.equal(changed.status, 200); assert.equal((await changed.json()).user.mustChangePassword, false);
    assert.equal((await f.request('/api/dashboard', undefined, temporary.cookie)).status, 401);
    const fresh = await f.sign('login', { username: alice.username, password: 'personal-new-29' });
    assert.equal((await f.request(`/api/sessions/${record.session.id}`, undefined, fresh.cookie)).status, 200);
    assert.equal((await f.request(`/api/admin/users/${a.user.id}/status`, { disabled: true }, admin.cookie)).status, 200);
    assert.equal((await f.request('/api/dashboard', undefined, fresh.cookie)).status, 401);
    assert.equal((await f.request('/api/auth/login', { username: alice.username, password: 'personal-new-29' })).status, 401);
    await f.request(`/api/admin/users/${a.user.id}/status`, { disabled: false }, admin.cookie);
    const restored = await f.sign('login', { username: alice.username, password: 'personal-new-29' });
    assert.equal((await f.request(`/api/sessions/${record.session.id}`, undefined, restored.cookie)).status, 200);
    await f.accounts.resetPassword(admin.user.id, 'recovered-admin-29', true);
    assert.equal((await f.request('/api/admin/users', undefined, admin.cookie)).status, 401);
    assert.equal((await f.sign('login', { username: owner.username, password: 'recovered-admin-29' })).user.mustChangePassword, true);
  } finally { await f.close(); }
});

test('初始化并发只有一个管理员；注册并发不重复创建同名用户', async () => {
  const f = await fixture();
  try {
    const responses = await Promise.all([f.request('/api/auth/setup', owner), f.request('/api/auth/setup', { ...owner, username: 'other_owner' })]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
    assert.equal(f.accounts.list().filter(u => u.role === 'admin').length, 1);
    const registrations = await Promise.all([f.request('/api/auth/register', alice), f.request('/api/auth/register', alice)]);
    assert.deepEqual(registrations.map(r => r.status).sort(), [201, 409]);
  } finally { await f.close(); }
});

test('旧数据库自动一致性备份；初始化后仅管理员继承旧课程、小芽和足迹，重启不重复分配', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mindsprout-legacy-'));
  const filename = path.join(directory, 'learning.sqlite'), sessionId = randomUUID(), assistantId = randomUUID();
  const old = new DatabaseSync(filename);
  old.exec(`CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,topic TEXT,mode TEXT,step INTEGER,created_at TEXT,updated_at TEXT);
    CREATE TABLE visits(module_id TEXT,section TEXT,topic TEXT,viewed_at TEXT,PRIMARY KEY(module_id,section,topic));
    CREATE TABLE assistant_sessions(id TEXT PRIMARY KEY);
    CREATE TABLE assistant_messages(id TEXT PRIMARY KEY,session_id TEXT,payload TEXT);`);
  old.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)').run(sessionId, '旧学习', '蛋白质', 'course-qa', 2, '2026-10-28', '2026-10-28');
  old.prepare('INSERT INTO visits VALUES(?,?,?,?)').run('food-nutrients', '蛋白质', '蛋白质', '2026-10-28');
  old.prepare('INSERT INTO assistant_sessions VALUES(?)').run(assistantId);
  old.prepare('INSERT INTO assistant_messages VALUES(?,?,?)').run(randomUUID(), assistantId, JSON.stringify({ id: randomUUID(), role: 'user', text: '旧助手聊天', status: 'complete', createdAt: '2026-10-28' })); old.close();
  let f = await fixture(new LearningStore(filename));
  try {
    const backups = readdirSync(path.join(directory, 'backups')); assert.equal(backups.length, 1);
    const copy = new DatabaseSync(path.join(directory, 'backups', backups[0]), { readOnly: true });
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 1);
    assert.equal(copy.prepare("SELECT 1 FROM sqlite_master WHERE name='account_users'").get(), undefined); copy.close();
    const admin = await f.sign('setup', owner), a = await f.sign('register', alice);
    assert.equal((await f.request(`/api/sessions/${sessionId}`, undefined, admin.cookie)).status, 200);
    assert.equal((await f.request(`/api/assistant/sessions/${assistantId}`, undefined, admin.cookie)).status, 200);
    assert.equal(f.store.runAsUser(admin.user.id, () => f.store.visits().length), 1);
    assert.equal((await f.request(`/api/sessions/${sessionId}`, undefined, a.cookie)).status, 404);
    await f.close(); f = await fixture(new LearningStore(filename));
    assert.equal(f.accounts.needsSetup, false); assert.equal(f.accounts.list().length, 2);
    assert.equal((await f.request(`/api/sessions/${sessionId}`, undefined, admin.cookie)).status, 200);
    assert.equal(readdirSync(path.join(directory, 'backups')).length, 1);
    assert.equal(f.store.db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
  } finally { await f.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('停用立即中止该账号的小芽生成，不影响其他账号；越权停止不会中止真实所有者任务', async () => {
  const aborted = new Set<string>();
  const runner: AssistantRunner = { async run(options) {
    const message = options.history.at(-1)!.text; options.onDelta('测试增量');
    await new Promise<void>((_resolve, reject) => options.signal.addEventListener('abort', () => { aborted.add(message); reject(new Error('cancelled')); }, { once: true }));
    return 'unreachable';
  } };
  const f = await fixture(undefined, runner);
  try {
    const admin = await f.sign('setup', owner), a = await f.sign('register', alice), b = await f.sign('register', bob);
    const aChat = await (await f.request('/api/assistant/sessions', {}, a.cookie)).json(), bChat = await (await f.request('/api/assistant/sessions', {}, b.cookie)).json();
    const aStream = await f.request(`/api/assistant/sessions/${aChat.id}/messages`, { message: '甲正在生成' }, a.cookie);
    const bStream = await f.request(`/api/assistant/sessions/${bChat.id}/messages`, { message: '乙正在生成' }, b.cookie);
    const ar = aStream.body!.getReader(), br = bStream.body!.getReader(); await ar.read(); await br.read();
    assert.equal((await f.request(`/api/assistant/sessions/${aChat.id}/stop`, {}, b.cookie)).status, 404); assert.equal(aborted.size, 0);
    await f.request(`/api/admin/users/${a.user.id}/status`, { disabled: true }, admin.cookie);
    await ar.read().catch(() => {});
    assert.equal(aborted.has('甲正在生成'), true); assert.equal(aborted.has('乙正在生成'), false);
    assert.equal((await f.request(`/api/assistant/sessions/${bChat.id}`, undefined, b.cookie)).status, 200);
    await br.cancel();
    for (let i = 0; i < 50 && !aborted.has('乙正在生成'); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(aborted.has('乙正在生成'), true);
    await new Promise(resolve => setImmediate(resolve));
  } finally { await f.close(); }
});

test('停用同时中止课程生成和评分，忽略迟到成功结果，保留原始作答且不影响其他账号', async () => {
  const store = new LearningStore(':memory:'), library = new EvidenceLibrary(), started = new Set<string>(), aborted = new Set<string>();
  class WaitingAgent extends CourseAgent {
    override async run<T>(mode: Mode, id: string, _task: string, schema: z.ZodType<T>, kind: string, options: RunOptions = {}): Promise<AgentResult<T>> {
      started.add(id);
      await new Promise<void>(resolve => options.signal!.addEventListener('abort', () => { aborted.add(id); resolve(); }, { once: true }));
      // Simulate an upstream provider that returns success even after cancellation.
      const value = kind === 'feedback' ? { kind: 'feedback', verdict: 'correct', score: 1, blocks: [], possibleCause: '', followUp: '', nextPractice: '' }
        : { kind: 'answer', title: '迟到回复', insufficient: true, blocks: [], notice: '迟到回复' };
      return { output: schema.parse(value), sources: [], trace: { skill: mode, tools: [], evidenceIds: [], durationMs: 1 } };
    }
  }
  const f = await fixture(store, undefined, new WaitingAgent(library, store));
  try {
    const admin = await f.sign('setup', owner), a = await f.sign('register', alice), b = await f.sign('register', bob);
    const make = async (cookie: string) => (await (await f.request('/api/sessions', {}, cookie)).json()).session.id as string;
    const chatId = await make(a.cookie), gradeId = await make(a.cookie), bId = await make(b.cookie);
    const q = store.runAsUser(a.user.id, () => { store.createQuiz(gradeId, '自测', [question]); return store.quizzes(gradeId)[0].questions[0]; });
    const accept = { Accept: 'text/event-stream' };
    const responses = await Promise.all([
      f.request(`/api/sessions/${chatId}/messages`, { message: '甲的问题' }, a.cookie, accept),
      f.request(`/api/questions/${q.id}/answer`, { answer: '氨基酸' }, a.cookie, accept),
      f.request(`/api/sessions/${bId}/messages`, { message: '乙的问题' }, b.cookie, accept),
    ]);
    assert.equal(started.size, 3);
    const completed = responses.map(response => response.text().catch(() => 'cancelled'));
    await f.request(`/api/admin/users/${a.user.id}/status`, { disabled: true }, admin.cookie);
    await Promise.all(completed.slice(0, 2)); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([...aborted].sort(), [chatId, gradeId].sort());
    store.runAsUser(a.user.id, () => {
      assert.equal(store.messages(chatId).some(m => m.text === '迟到回复'), false);
      const attempt = store.attempt(q.id)!;
      assert.equal(attempt.status, 'failed'); assert.equal(attempt.original_answer, '氨基酸'); assert.equal(attempt.feedback, null);
    });
    assert.equal((await f.request('/api/dashboard', undefined, b.cookie)).status, 200);
    await f.request(`/api/admin/users/${b.user.id}/status`, { disabled: true }, admin.cookie);
    await completed[2]; await new Promise(resolve => setImmediate(resolve));
  } finally { await f.close(); }
});

test('本机管理员恢复命令使用指定数据库，撤销旧登录并要求修改临时密码', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mindsprout-recovery-'));
  const f = await fixture(new LearningStore(path.join(directory, 'learning.sqlite')));
  try {
    const admin = await f.sign('setup', owner);
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/recover-account.ts', owner.username, '--stdin'], {
      cwd: process.cwd(), env: { ...process.env, LEARNING_DATA_DIR: directory }, input: 'recovery-password-29\nrecovery-password-29\n', encoding: 'utf8', timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout.includes('recovery-password-29'), false);
    assert.equal((await f.request('/api/dashboard', undefined, admin.cookie)).status, 401);
    assert.equal((await f.sign('login', { username: owner.username, password: 'recovery-password-29' })).user.mustChangePassword, true);
  } finally { await f.close(); rmSync(directory, { recursive: true, force: true }); }
});
