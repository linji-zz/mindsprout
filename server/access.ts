import express from 'express';
import { z } from 'zod';
import { Accounts, passwordInput } from './accounts.ts';
import { AppError } from './config.ts';
import type { Account, AccessState } from '../shared/accounts.ts';

declare global {
  namespace Express { interface Request { account?: Account; accountSignal?: AbortSignal } }
}
const cookieNames = ['mindsprout_account', 'mindsprout_account_secure'] as const;
export function localSetupAllowed(req: express.Request) {
  if (['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(header => req.get(header))) return false;
  const origin = req.get('origin');
  if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) return false;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.get('host') || '');
}
export function createAccess(accounts: Accounts) {
  const router = express.Router();
  const tokens = (req: express.Request) => (req.headers.cookie || '').split(';').flatMap(part => {
    const [name, value] = part.trim().split('=');
    return cookieNames.includes(name as typeof cookieNames[number]) && /^[\w-]{43}$/.test(value || '') ? [value] : [];
  });
  const current = (req: express.Request) => tokens(req).map(token => ({ token, session: accounts.session(token) })).find(item => item.session);
  const secure = (req: express.Request) => req.secure || req.get('origin')?.startsWith('https://') === true;
  const setCookie = (req: express.Request, res: express.Response, user: Account) => {
    for (const token of tokens(req)) accounts.revoke(token);
    for (const name of cookieNames) res.clearCookie(name, { path: '/', httpOnly: true, sameSite: 'lax', secure: name.endsWith('_secure') });
    res.cookie(cookieNames[secure(req) ? 1 : 0], accounts.issue(user.id), { httpOnly: true, sameSite: 'lax', path: '/', secure: secure(req), maxAge: Math.min(7 * 86400000, (user.guestExpiresAt ?? Infinity) - Date.now()) });
  };
  const state = (req: express.Request, user = current(req)?.session?.user): AccessState => ({
    required: true, authenticated: Boolean(user), needsSetup: accounts.needsSetup, setupAllowed: localSetupAllowed(req), ...(user ? { user } : {}),
  });
  const requireAccess: express.RequestHandler = (req, _res, next) => {
    const user = current(req)?.session?.user;
    if (!user) throw new AppError('AUTH_REQUIRED', '请登录自己的账号后继续学习。', 401);
    if (req.get('X-MindSprout-User') && req.get('X-MindSprout-User') !== user.id)
      throw new AppError('ACCOUNT_CHANGED', '此浏览器已切换账号，请重新打开学习空间。', 401);
    req.account = user; next();
  };
  const requireAdmin: express.RequestHandler = (req, _res, next) => {
    if (req.account?.role !== 'admin') throw new AppError('ADMIN_REQUIRED', '这项操作需要管理员权限。', 403);
    next();
  };
  router.get('/session', (req, res) => res.json(state(req)));
  router.post('/setup', async (req, res) => {
    if (!localSetupAllowed(req)) throw new AppError('LOCAL_SETUP_ONLY', '请在服务器本机打开初始化页面。', 403);
    const user = await accounts.initializeAdmin(req.body); setCookie(req, res, user); res.status(201).json(state(req, user));
  });
  router.post('/register', async (req, res) => {
    const user = await accounts.register(req.body); setCookie(req, res, user); res.status(201).json(state(req, user));
  });
  router.post('/login', async (req, res) => {
    const body = z.object({ username: z.string().trim().min(1).max(32), password: z.string().min(1).max(128) }).strict().parse(req.body);
    const user = await accounts.login(body.username, body.password); setCookie(req, res, user); res.json(state(req, user));
  });
  router.post('/guest', (req, res) => {
    const { passphrase } = z.object({ passphrase: z.string().trim().min(1).max(128) }).strict().parse(req.body);
    if (passphrase !== '神奇四侠') throw new AppError('GUEST_PASSPHRASE', '访客暗号不正确，请重试。', 401);
    const user = accounts.createGuest(); setCookie(req, res, user); res.status(201).json(state(req, user));
  });
  router.post('/logout', (req, res) => {
    if (req.get('X-MindSprout-User') && req.get('X-MindSprout-User') !== current(req)?.session?.user.id)
      throw new AppError('ACCOUNT_CHANGED', '此浏览器已切换账号，请刷新页面。', 401);
    for (const token of tokens(req)) accounts.revoke(token);
    for (const name of cookieNames) res.clearCookie(name, { path: '/', httpOnly: true, sameSite: 'lax', secure: name.endsWith('_secure') });
    res.json({ authenticated: false });
  });
  router.use(requireAccess);
  router.post('/profile', (req, res) => {
    const { displayName } = z.object({ displayName: z.string().trim().min(1).max(40) }).strict().parse(req.body);
    res.json({ user: accounts.updateProfile(req.account!.id, displayName) });
  });
  router.post('/password', async (req, res) => {
    const { currentPassword, newPassword } = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordInput }).strict().parse(req.body);
    const user = await accounts.changePassword(req.account!.id, currentPassword, newPassword);
    setCookie(req, res, user); res.json(state(req, user));
  });
  const requireReady: express.RequestHandler = (req, _res, next) => {
    if (req.account?.mustChangePassword) throw new AppError('PASSWORD_CHANGE_REQUIRED', '请先修改临时密码。', 403);
    next();
  };
  const trackRequest: express.RequestHandler = (req, res, next) => {
    const token = current(req)!.token, controller = new AbortController();
    req.accountSignal = controller.signal;
    const untrack = accounts.track(req.account!.id, controller);
    const timer = setInterval(() => { if (!accounts.session(token)) controller.abort(); }, 1000);
    timer.unref();
    const cancel = () => { if (!res.writableEnded) res.destroy(); };
    controller.signal.addEventListener('abort', cancel, { once: true });
    const cleanup = () => { clearInterval(timer); untrack(); controller.signal.removeEventListener('abort', cancel); };
    res.once('finish', cleanup); res.once('close', cleanup); next();
  };
  return { router, requireAccess, requireAdmin, requireReady, trackRequest };
}
