import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Account } from '../shared/accounts.ts';
import { AppError } from './config.ts';

export const accountInput = z.object({
  username: z.string().trim().regex(/^[a-zA-Z0-9_]{3,32}$/),
  password: z.string().min(8).max(128), displayName: z.string().trim().min(1).max(40),
}).strict();
export const passwordInput = z.string().min(8).max(128);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const derive = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
});
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt:${salt}:${(await derive(password, salt)).toString('hex')}`;
}
async function verify(password: string, hash: string) {
  const [algorithm, salt, key] = hash.split(':');
  if (algorithm !== 'scrypt' || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(key)) return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(key, 'hex'));
}
function account(row: Record<string, unknown>): Account {
  return { id: String(row.id), username: String(row.username), displayName: String(row.display_name),
    role: row.role as Account['role'], disabled: Boolean(row.disabled), mustChangePassword: Boolean(row.must_change_password), createdAt: String(row.created_at),
    ...(row.guest_expires_at == null ? {} : { guestExpiresAt: Number(row.guest_expires_at) }) };
}
export class Accounts {
  private active = new Map<string, Set<AbortController>>();
  constructor(readonly db: DatabaseSync) {}
  get needsSetup() { return !this.db.prepare('SELECT 1 FROM account_users LIMIT 1').get(); }
  get(id: string) {
    const row = this.db.prepare('SELECT * FROM account_users WHERE id=?').get(id);
    if (!row) throw new AppError('NOT_FOUND', '账号不存在。', 404);
    return account(row);
  }
  list() { return this.db.prepare('SELECT * FROM account_users ORDER BY created_at,id').all().map(account); }
  private insert(input: z.infer<typeof accountInput>, hash: string, role: Account['role']) {
    const id = randomUUID();
    try {
      this.db.prepare('INSERT INTO account_users(id,username,display_name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)')
        .run(id, input.username, input.displayName, hash, role, new Date().toISOString());
    } catch (error) {
      if (this.db.prepare('SELECT 1 FROM account_users WHERE username=? COLLATE NOCASE').get(input.username))
        throw new AppError('USERNAME_TAKEN', '这个用户名已被使用，请换一个。', 409);
      throw error;
    }
    return this.get(id);
  }
  async initializeAdmin(value: unknown) {
    const input = accountInput.parse(value), hash = await hashPassword(input.password);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.needsSetup) throw new AppError('ALREADY_INITIALIZED', '管理员已初始化。', 409);
      const user = this.insert(input, hash, 'admin');
      this.db.prepare("INSERT INTO account_settings(key,value) VALUES('legacy_owner',?)").run(user.id);
      this.db.prepare('UPDATE sessions SET user_id=? WHERE user_id IS NULL').run(user.id);
      this.db.prepare('UPDATE assistant_sessions SET user_id=? WHERE user_id IS NULL').run(user.id);
      this.db.prepare("UPDATE visits SET user_id=? WHERE user_id=''").run(user.id);
      this.db.exec('COMMIT'); return user;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  async register(value: unknown) {
    const input = accountInput.parse(value);
    if (this.needsSetup) throw new AppError('SETUP_REQUIRED', '请先由站点所有者在本机初始化管理员。', 409);
    return this.insert(input, await hashPassword(input.password), 'user');
  }
  createGuest() {
    if (this.needsSetup) throw new AppError('SETUP_REQUIRED', '请先由站点所有者在本机初始化管理员。', 409);
    const id = randomUUID(), created = Date.now();
    // This marker is deliberately not a password hash: guests only enter through the passphrase route.
    this.db.prepare('INSERT INTO account_users(id,username,display_name,password_hash,role,created_at,guest_expires_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, `guest_${id.replaceAll('-', '').slice(0, 24)}`, '访客', 'guest', 'user', new Date(created).toISOString(), created + 7 * 86400000);
    return this.get(id);
  }
  async login(username: string, password: string) {
    const row = this.db.prepare('SELECT * FROM account_users WHERE username=? COLLATE NOCASE').get(username.trim());
    const valid = row ? await verify(password, String(row.password_hash)) : (await derive(password, '00000000000000000000000000000000'), false);
    if (!row || !valid || row.disabled || row.guest_expires_at != null) throw new AppError('LOGIN_FAILED', '用户名或密码不正确，或账号已停用。', 401);
    const current = this.db.prepare('SELECT * FROM account_users WHERE id=?').get(row.id)!;
    if (current.disabled || current.password_hash !== row.password_hash) throw new AppError('LOGIN_FAILED', '账号状态已变化，请重新登录。', 401);
    return account(current);
  }
  issue(userId: string) {
    const user = this.get(userId), expiresAt = Math.min(Date.now() + 7 * 86400000, user.guestExpiresAt ?? Infinity);
    if (user.disabled || expiresAt <= Date.now()) throw new AppError('AUTH_REQUIRED', '账号已停用或已到期。', 401);
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM account_sessions WHERE expires_at<=?').run(Date.now());
    this.db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run(digest(token), userId, expiresAt);
    return token;
  }
  session(token: string) {
    const now = Date.now();
    const row = this.db.prepare('SELECT u.*,s.expires_at FROM account_sessions s JOIN account_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.disabled=0 AND (u.guest_expires_at IS NULL OR u.guest_expires_at>?)').get(digest(token), now, now);
    return row ? { user: account(row), expiresAt: Number(row.expires_at) } : undefined;
  }
  revoke(token: string) { this.db.prepare('DELETE FROM account_sessions WHERE token_hash=?').run(digest(token)); }
  revokeUser(id: string) {
    this.db.prepare('DELETE FROM account_sessions WHERE user_id=?').run(id);
    for (const controller of this.active.get(id) || []) controller.abort(new Error('账号登录状态已失效'));
  }
  updateProfile(id: string, displayName: string) {
    this.db.prepare('UPDATE account_users SET display_name=? WHERE id=?').run(displayName, id); return this.get(id);
  }
  async changePassword(id: string, oldPassword: string, newPassword: string) {
    if (this.get(id).guestExpiresAt != null) throw new AppError('GUEST_PASSWORD', '访客账号不能设置登录密码，请注册自己的账号。', 403);
    const row = this.db.prepare('SELECT * FROM account_users WHERE id=?').get(id);
    if (!row || !await verify(oldPassword, String(row.password_hash))) throw new AppError('PASSWORD_INCORRECT', '当前密码不正确。', 400);
    if (oldPassword === newPassword) throw new AppError('PASSWORD_UNCHANGED', '新密码需要与当前密码不同。', 400);
    const hash = await hashPassword(passwordInput.parse(newPassword));
    const changed = this.db.prepare('UPDATE account_users SET password_hash=?,must_change_password=0 WHERE id=? AND password_hash=? AND disabled=0').run(hash, id, row.password_hash);
    if (!changed.changes) throw new AppError('AUTH_REQUIRED', '账号状态已变化，请重新登录。', 401);
    this.revokeUser(id); return this.get(id);
  }
  disable(actorId: string, id: string, disabled: boolean) {
    const user = this.get(id);
    if (id === actorId || user.role === 'admin') throw new AppError('ADMIN_PROTECTED', '初始管理员不能在此停用。', 403);
    this.db.prepare('UPDATE account_users SET disabled=? WHERE id=?').run(Number(disabled), id);
    if (disabled) this.revokeUser(id);
    return this.get(id);
  }
  async resetPassword(id: string, password: string, localRecovery = false) {
    const user = this.get(id);
    if (user.guestExpiresAt != null) throw new AppError('GUEST_PASSWORD', '访客账号不能设置登录密码。', 403);
    if (user.role === 'admin' && !localRecovery) throw new AppError('ADMIN_PROTECTED', '管理员密码请通过本机恢复命令重置。', 403);
    const row = this.db.prepare('SELECT password_hash FROM account_users WHERE id=?').get(id)!;
    const hash = await hashPassword(passwordInput.parse(password));
    const changed = this.db.prepare('UPDATE account_users SET password_hash=?,must_change_password=1 WHERE id=? AND password_hash=?').run(hash, id, row.password_hash);
    if (!changed.changes) throw new AppError('ACCOUNT_CHANGED', '账号状态已变化，请重试。', 409);
    this.revokeUser(id); return this.get(id);
  }
  track(userId: string, controller: AbortController) {
    const controllers = this.active.get(userId) || new Set();
    controllers.add(controller); this.active.set(userId, controllers);
    return () => { controllers.delete(controller); if (!controllers.size) this.active.delete(userId); };
  }
}
