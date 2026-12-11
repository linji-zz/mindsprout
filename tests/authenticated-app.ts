// Existing feature tests exercise their real HTTP routes with an authenticated owner.
// Authentication, public registration and cross-owner access are tested separately.
import { createApp as application } from '../server/app.ts';
const nativeFetch = globalThis.fetch;
const fixtures = new Map<string, Promise<string>>();
export function createApp(...args: Parameters<typeof application>) {
  const instance = application(...args);
  let cookie: Promise<string> | undefined;
  const listen = instance.app.listen.bind(instance.app);
  instance.app.listen = ((...options: Parameters<typeof listen>) => {
    cookie ??= instance.accounts.initializeAdmin({ username: 'test_owner', password: 'fixture-password-29', displayName: '测试管理员' })
      .then(user => `mindsprout_account=${instance.accounts.issue(user.id)}`);
    const server = listen(...options);
    server.once('listening', () => {
      const address = server.address();
      if (address && typeof address !== 'string') {
        const base = `http://127.0.0.1:${address.port}`;
        fixtures.set(base, cookie!); server.once('close', () => fixtures.delete(base));
      }
    });
    return server;
  }) as typeof instance.app.listen;
  return instance;
}
export const fetch: typeof globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const cookie = fixtures.get(url.origin), headers = new Headers(init?.headers);
  if (cookie && !headers.has('cookie')) headers.set('cookie', await cookie);
  return nativeFetch(input, { ...init, headers });
};
