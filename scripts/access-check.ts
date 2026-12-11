import assert from 'node:assert/strict';
import type { BrowserContext } from 'playwright';
import type { Account } from '../shared/accounts.ts';

type CheckAccess = string | { initialize: true };
const nativeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
function credentials(options?: CheckAccess) {
  return typeof options === 'object' ? { username: 'check_owner', password: 'isolated-check-password-29', displayName: '验收管理员' }
    : { username: process.env.CHECK_USERNAME || '', password: options || process.env.CHECK_PASSWORD || '', displayName: '' };
}
export async function accessHeaders(base: string, options?: CheckAccess): Promise<Record<string, string>> {
  const input = credentials(options), state = await (await nativeFetch(base + '/api/auth/session')).json();
  if (!input.username || !input.password) throw new Error('请通过 CHECK_USERNAME、CHECK_PASSWORD 提供测试账号；不会使用旧共享暗号。');
  const initialize = typeof options === 'object' && state.needsSetup;
  if (initialize && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) throw new Error('隔离测试账号只能在本机初始化。');
  const response = await nativeFetch(base + `/api/auth/${initialize ? 'setup' : 'login'}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin }, body: JSON.stringify(initialize ? input : { username: input.username, password: input.password }) });
  assert.equal(response.status, initialize ? 201 : 200, 'test account login accepted');
  const cookie = response.headers.getSetCookie().filter(value => /Max-Age=604800/.test(value)).map(value => value.split(';')[0]).join('; ');
  cookies.set(new URL(base).origin, cookie);
  return { Cookie: cookie };
}
export async function loginBrowser(context: BrowserContext, base: string, options?: CheckAccess) {
  const headers = await accessHeaders(base, options);
  const response = await nativeFetch(base + '/api/auth/session', { headers });
  const user = (await response.json()).user as Account;
  const [name, value] = headers.Cookie.split('=');
  await context.addCookies([{ name, value, url: new URL(base).origin, httpOnly: true, sameSite: 'Lax', secure: base.startsWith('https://'), expires: Date.now() / 1000 + 604800 }]);
  await context.addInitScript(id => { Object.defineProperty(window, '__checkAccountId', { value: id }); }, user.id);
  return user;
}
export const checkFetch: typeof globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input)), headers = new Headers(init?.headers);
  if (cookies.has(url.origin) && !headers.has('Cookie')) headers.set('Cookie', cookies.get(url.origin)!);
  return nativeFetch(input, { ...init, headers });
};
