import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { X, LoaderCircle } from 'lucide-react';
import type { Account, AccessState } from '../shared/accounts';
import { api } from './api';
import { useAccount } from './AccountContext';
import './accounts.css';

function AccountDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; ref.current?.showModal(); return () => { ref.current?.close(); previous?.focus(); }; }, []);
  return <dialog ref={ref} className="account-dialog" aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2>{title}</h2><button className="icon-button" aria-label={`关闭${title}`} onClick={onClose}><X size={20}/></button></header>{children}
  </dialog>;
}

export function AccountForm({ user, onUpdated, forced = false }: { user: Account; onUpdated: (user: Account) => void; forced?: boolean }) {
  const [displayName, setDisplayName] = useState(user.displayName), [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState(''), [confirm, setConfirm] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  async function submit(event: FormEvent, kind: 'profile' | 'password') {
    event.preventDefault(); if (busy) return; setError(''); setMessage('');
    if (kind === 'password' && newPassword !== confirm) { setError('两次输入的新密码不一致。'); return; }
    setBusy(true);
    try {
      const result = await api<AccessState & { user: Account }>(`/api/auth/${kind}`, kind === 'profile' ? { displayName } : { currentPassword, newPassword });
      onUpdated(result.user); setCurrentPassword(''); setNewPassword(''); setConfirm('');
      setMessage(kind === 'profile' ? '昵称已保存。' : '密码已更新，其他设备需要重新登录。');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="account-body">
    <p className="account-identity">{user.username} · {user.guestExpiresAt != null ? '访客' : user.role === 'admin' ? '管理员' : '学习者'}</p>
    {user.guestExpiresAt != null && <p className="account-help">访客账号和学习记录将于 {new Date(user.guestExpiresAt).toLocaleString('zh-CN')} 到期清理。主动退出后再次进入会创建新的访客账号；访客不能设置登录密码。</p>}
    {forced && <p>这是临时密码，请设置自己的新密码后继续学习。</p>}
    {!forced && <form className="account-form" onSubmit={event => void submit(event, 'profile')}><label>显示昵称<input value={displayName} onChange={e => setDisplayName(e.target.value)} maxLength={40} required autoComplete="nickname"/></label><button className="primary" disabled={busy || !displayName.trim()}>保存昵称</button></form>}
    {user.guestExpiresAt == null && <form className="account-form" onSubmit={event => void submit(event, 'password')}>
      <h3>{forced ? '设置新密码' : '修改密码'}</h3>
      <label>{forced ? '临时密码' : '当前密码'}<input type="password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} required maxLength={128} autoComplete="current-password"/></label>
      <label>新密码<input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required minLength={8} maxLength={128} autoComplete="new-password"/></label>
      <label>确认新密码<input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} required minLength={8} maxLength={128} autoComplete="new-password"/></label>
      <p className="account-help">密码至少 8 位。更新后，原有登录凭证全部失效。</p>
      <button className="primary" disabled={busy}>{busy && <LoaderCircle size={15} className="spin"/>}{forced ? '保存并进入学习' : '更新密码'}</button>
    </form>}
    {error && <p className="access-error" role="alert">{error}</p>}{message && <p className="account-success" role="status">{message}</p>}
    {user.guestExpiresAt == null && <p className="account-help">忘记密码请联系管理员；管理员可通过本机恢复命令重置密码。</p>}
  </div>;
}
export function AccountPanel({ onClose }: { onClose: () => void }) {
  const { user, onUpdated } = useAccount();
  if (!user || !onUpdated) return null;
  return <AccountDialog title="我的账号" onClose={onClose}><AccountForm user={user} onUpdated={onUpdated}/></AccountDialog>;
}

export function AdminUsers({ onClose }: { onClose: () => void }) {
  const [users, setUsers] = useState<Account[]>([]), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false), [reset, setReset] = useState<Account>(), [password, setPassword] = useState('');
  const refresh = async () => setUsers((await api<{ users: Account[] }>('/api/admin/users')).users);
  useEffect(() => { void refresh().catch(e => setError(e.message)); }, []);
  async function status(user: Account) {
    if (!window.confirm(`${user.disabled ? '恢复' : '禁用'}账号 ${user.username}？${user.disabled ? '' : '将立即退出并停止该账号的生成任务，历史记录保留。'}`)) return;
    setBusy(true); setError(''); setMessage('');
    try { await api(`/api/admin/users/${user.id}/status`, { disabled: !user.disabled }); await refresh(); setMessage('账号状态已更新。'); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function resetPassword(event: FormEvent) {
    event.preventDefault(); if (!reset || busy) return; setBusy(true); setError(''); setMessage('');
    try { await api(`/api/admin/users/${reset.id}/password`, { password }); setMessage(`${reset.username} 的临时密码已设置，请私下告知本人。下次登录必须修改。`); setReset(undefined); setPassword(''); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <AccountDialog title="账号管理" onClose={onClose}><div className="account-body">
    <p>管理账号状态与密码。个人聊天、作答和错题由各账号独立保存。</p>
    {error && <p className="access-error" role="alert">{error}</p>}{message && <p className="account-success" role="status">{message}</p>}
    <div className="account-users">{users.map(user => <article key={user.id}><div><strong>{user.displayName}</strong><span>{user.username} · {user.role === 'admin' ? '管理员' : user.disabled ? '已禁用' : '正常'}{user.guestExpiresAt != null ? ` · 访客，到期 ${new Date(user.guestExpiresAt).toLocaleString('zh-CN')}` : user.mustChangePassword ? ' · 待修改临时密码' : ''}</span></div>{user.role !== 'admin' && <div className="account-actions"><button className="text-button" disabled={busy} onClick={() => void status(user)}>{user.disabled ? '恢复账号' : '禁用账号'}</button>{user.guestExpiresAt == null && <button className="text-button" disabled={busy} onClick={() => { setReset(user); setPassword(''); setError(''); setMessage(''); }}>重置密码</button>}</div>}</article>)}</div>
    {reset && <form className="account-form account-reset" onSubmit={event => void resetPassword(event)}><h3>重置 {reset.username} 的密码</h3><label>临时密码<input type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)}/></label><p className="account-help">设置后立即撤销旧登录，用户下次登录必须修改。</p><div className="account-actions"><button className="primary" disabled={busy}>确认重置</button><button className="text-button" type="button" disabled={busy} onClick={() => { setReset(undefined); setPassword(''); }}>取消</button></div></form>}
  </div></AccountDialog>;
}
