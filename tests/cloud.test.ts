import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { request as httpRequest } from 'node:http';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';

const credentials = { username: 'owner_29', password: 'owner-password-29', displayName: '站点所有者' };
test('账号登录：强制鉴权、同源限制、Cookie安全属性、重启持久化、退出和过期', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mindsprout-accounts-'));
  const previousOrigins = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://learn.example.com';
  async function start() {
    const instance = createApp(new LearningStore(path.join(directory, 'learning.sqlite')));
    const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    return { ...instance, base: `http://127.0.0.1:${address.port}`, async close() {
      instance.speech.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); instance.store.close();
    } };
  }
  let instance = await start();
  const post = (url: string, body: unknown, headers = {}) => fetch(instance.base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const health = (cookie: string) => fetch(instance.base + '/api/health', { headers: { cookie } });
  try {
    assert.equal((await fetch(instance.base + '/')).status, 200);
    assert.equal((await fetch(instance.base + '/healthz')).status, 200);
    for (const url of ['/api/health', '/api/textbook.pdf', '/api/textbook/pages/21.png', '/api/dashboard', '/api/assistant/sessions'])
      assert.equal((await fetch(instance.base + url)).status, 401);
    const state = await (await fetch(instance.base + '/api/auth/session')).json();
    assert.equal(state.needsSetup, true); assert.equal(state.setupAllowed, true);
    assert.equal((await post('/api/auth/register', credentials)).status, 409);
    const remoteSetupStatus = await new Promise<number>(resolve => {
      const request = httpRequest(instance.base + '/api/auth/setup', { method: 'POST', headers: { host: 'public.example.com', 'x-forwarded-for': '127.0.0.1', 'content-type': 'application/json' } }, response => { response.resume(); resolve(response.statusCode!); });
      request.end(JSON.stringify(credentials));
    });
    assert.equal(remoteSetupStatus, 403);
    assert.equal((await post('/api/auth/setup', credentials, { 'x-forwarded-host': 'localhost' })).status, 403);
    assert.equal((await post('/api/auth/setup', credentials, { origin: 'https://learn.example.com' })).status, 403);
    assert.equal((await post('/api/auth/setup', credentials, { origin: 'https://evil.example.com' })).status, 403);
    const initialized = await post('/api/auth/setup', credentials); assert.equal(initialized.status, 201);
    const initialUser = (await initialized.json()).user;
    assert.equal(initialUser.role, 'admin'); assert.equal('password_hash' in initialUser, false);
    assert.equal((await post('/api/auth/setup', credentials)).status, 409);
    assert.equal((await post('/api/auth/login', { username: credentials.username, password: 'wrong-password' })).status, 401);
    const accepted = await post('/api/auth/login', credentialsForLogin());
    const setCookie = accepted.headers.getSetCookie().find(value => value.startsWith('mindsprout_account=') && value.includes('Max-Age=604800'))!;
    assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Lax/); assert.doesNotMatch(setCookie, /; Secure/);
    const cookie = setCookie.split(';')[0];
    const secure = await post('/api/auth/login', credentialsForLogin(), { origin: 'https://learn.example.com' });
    assert.ok(secure.headers.getSetCookie().some(value => value.startsWith('mindsprout_account_secure=') && /; Secure/.test(value) && /Max-Age=604800/.test(value)));
    assert.equal((await health('mindsprout_access=old-passphrase-cookie')).status, 401);
    assert.equal((await health(cookie)).status, 200);
    assert.equal((await post('/api/sessions', {}, { cookie, origin: 'https://evil.example.com' })).status, 403);
    assert.equal((await post('/api/sessions', {}, { cookie })).status, 201);
    await instance.close(); instance = await start();
    assert.equal((await health(cookie)).status, 200); assert.equal(instance.store.listSessions().length, 1);
    assert.equal((await post('/api/auth/logout', {}, { cookie })).status, 200);
    assert.equal((await health(cookie)).status, 401);
    const token = instance.accounts.issue(initialUser.id);
    instance.store.db.prepare('UPDATE account_sessions SET expires_at=?').run(Date.now() - 1);
    assert.equal((await health(`mindsprout_account=${token}`)).status, 401);
    assert.equal(readdirSync(directory).some(name => name.includes('password')), false);
  } finally {
    await instance.close(); rmSync(directory, { recursive: true, force: true });
    if (previousOrigins === undefined) delete process.env.ALLOWED_ORIGINS; else process.env.ALLOWED_ORIGINS = previousOrigins;
  }
});
function credentialsForLogin() { return { username: credentials.username, password: credentials.password }; }
