import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, LoaderCircle } from 'lucide-react';
import { BrandMark } from './NutritionArt';
import { api, setClientAccountId } from './api';
import { AccountContext } from './AccountContext';
import { ThemeProvider } from './Theme';
import { AccountForm } from './AccountPanel';
import type { AccessState } from '../shared/accounts';
import './access.css';

const loadApp = () => import('./App');
const sessionHint = 'mindsprout-session-hint';
function hasSessionHint() { try { return localStorage.getItem(sessionHint) === '1'; } catch { return false; } }
const changeKey = 'mindsprout-account-change';
function notifyTabs() { try { localStorage.setItem(changeKey, `${Date.now()}:${Math.random()}`); } catch { /* Focus checks also synchronize tabs. */ } }
export function AccessGate() {
  const [App, setApp] = useState<typeof import('./App')['default']>();
  const [access, setAccess] = useState<AccessState>(), [tab, setTab] = useState<'login' | 'register' | 'guest'>('login');
  const [username, setUsername] = useState(''), [password, setPassword] = useState(''), [displayName, setDisplayName] = useState(''), [confirm, setConfirm] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const revision = useRef(0), changing = useRef(false);
  function apply(state: AccessState) {
    revision.current++; setClientAccountId(state.user?.id); setAccess(state);
    // A download hint only: the server session remains the source of authentication.
    try { if (state.user && !state.user.mustChangePassword) localStorage.setItem(sessionHint, '1'); else localStorage.removeItem(sessionHint); } catch { /* Storage is optional. */ }
  }
  function prepareApp() { return loadApp().then(module => setApp(() => module.default)); }
  async function check() {
    if (changing.current) return;
    const version = ++revision.current;
    const prepared = hasSessionHint() ? prepareApp() : undefined;
    void prepared?.catch(() => {});
    try {
      const state = await api<AccessState>('/api/auth/session');
      if (state.user && !state.user.mustChangePassword) await (prepared || prepareApp());
      if (version === revision.current) apply(state);
    }
    catch { if (version === revision.current) setError('暂时无法连接，请重试。'); }
  }
  useEffect(() => {
    void check();
    const expired = () => { revision.current++; setClientAccountId(undefined); setAccess(undefined); setError('登录状态已变化，请重新登录。'); void check(); };
    const storage = (event: StorageEvent) => { if (event.key === changeKey) expired(); };
    const focus = () => { void check(); };
    window.addEventListener('mindsprout-access-expired', expired); window.addEventListener('storage', storage); window.addEventListener('focus', focus);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void check(); }, 15000);
    return () => { clearInterval(timer); window.removeEventListener('mindsprout-access-expired', expired); window.removeEventListener('storage', storage); window.removeEventListener('focus', focus); };
  }, []);
  const setup = Boolean(access?.needsSetup && access.setupAllowed);
  const registering = setup || tab === 'register';
  const guest = !setup && tab === 'guest';
  function switchTab(next: typeof tab) {
    setTab(next); setError(''); setPassword(''); setConfirm(''); setPassphrase('');
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return; setError('');
    if (registering && password !== confirm) { setError('两次输入的密码不一致。'); return; }
    setBusy(true); changing.current = true; revision.current++;
    const prepared = prepareApp(); void prepared.catch(() => {});
    try {
      const state = await api<AccessState>(`/api/auth/${setup ? 'setup' : tab}`, guest ? { passphrase } : registering ? { username, password, displayName } : { username, password });
      if (state.user && !state.user.mustChangePassword) await prepared;
      setPassword(''); setConfirm(''); setPassphrase(''); apply(state); notifyTabs();
    } catch (e) { setError((e as Error).message); } finally { changing.current = false; setBusy(false); }
  }
  async function logout() {
    changing.current = true; revision.current++;
    try { await api('/api/auth/logout', {}); setPassword(''); setConfirm(''); setPassphrase(''); setError(''); setTab('login'); apply(await api<AccessState>('/api/auth/session')); notifyTabs(); }
    catch (e) { window.alert((e as Error).message); }
    finally { changing.current = false; }
  }
  const user = access?.user;
  if (user && !user.mustChangePassword) return <AccountContext.Provider key={user.id} value={{ user, onUpdated: updated => { apply({ ...access!, user: updated }); notifyTabs(); } }}><ThemeProvider>{App ? <App onLogout={logout}/> : <div className="access-loading" role="status"><LoaderCircle className="spin" size={21}/>正在打开学习空间…</div>}</ThemeProvider></AccountContext.Provider>;
  return <main className="access-page"><div className="access-orbit access-orbit-one" aria-hidden="true"/><div className="access-orbit access-orbit-two" aria-hidden="true"/>
    <section className="access-card" aria-labelledby="access-title">
      <div className="access-brand"><span className="access-mark"><BrandMark/></span><span>知芽<small>MindSprout</small></span></div>
      <p className="access-eyebrow">给好奇心一个生长的地方</p>
      <h1 id="access-title">{user ? '保护你的学习空间' : setup ? '创建你的管理员账号' : '欢迎来到'}<br/><span>知芽 MindSprout</span></h1>
      {user ? <><AccountForm key={user.id} user={user} forced onUpdated={updated => { apply({ ...access!, user: updated }); notifyTabs(); }}/><button className="text-button" onClick={() => void logout()}>退出账号</button></> : !access ? <div className="access-check" role="status">{error ? <><p>{error}</p><button className="primary" onClick={() => void check()}>重新连接</button></> : <><LoaderCircle className="spin" size={20}/>正在准备学习空间…</>}</div> : access.needsSetup && !access.setupAllowed ? <p className="account-local-note">站点所有者尚未初始化管理员，请在服务器本机访问 http://127.0.0.1:3000 完成初始化。</p> : <>
        <p className="access-description">{setup ? '现有学习记录将保留在这个账号中。' : '每个人，都有自己的学习空间。'}</p>
        {!setup && <div className="access-tabs" role="tablist" aria-label="账号入口"><button role="tab" aria-selected={tab === 'login'} disabled={busy} onClick={() => switchTab('login')}>登录</button><button role="tab" aria-selected={tab === 'register'} disabled={busy} onClick={() => switchTab('register')}>注册</button><button role="tab" aria-selected={guest} disabled={busy} onClick={() => switchTab('guest')}>访客登录</button></div>}
        <form onSubmit={event => void submit(event)} className="access-form">
          {guest ? <><label htmlFor="guest-passphrase">访客暗号</label><input id="guest-passphrase" type="text" inputMode="text" placeholder="请输入访客暗号" autoComplete="off" value={passphrase} onChange={e => setPassphrase(e.target.value)} required maxLength={128} aria-describedby="guest-help"/><p id="guest-help" className="account-help">独立体验完整学习功能，学习记录从创建起保留 7 天，到期自动清理。主动退出后，再次进入会创建新的访客账号。</p></> : <>
          <label htmlFor="account-username">用户名</label><input id="account-username" value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" autoCapitalize="off" spellCheck={false} required minLength={registering ? 3 : 1} maxLength={32} pattern={registering ? '[a-zA-Z0-9_]{3,32}' : undefined}/>
          {registering && <><p className="account-help">3–32 位字母、数字或下划线，注册后不变。</p><label htmlFor="account-nickname">显示昵称</label><input id="account-nickname" value={displayName} onChange={e => setDisplayName(e.target.value)} autoComplete="nickname" required maxLength={40}/></>}
          <label htmlFor="account-password">密码</label><input id="account-password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} required minLength={registering ? 8 : 1} maxLength={128}/>
          {registering && <><p className="account-help">至少 8 位，建议混合字母、数字与符号。</p><label htmlFor="account-confirm">确认密码</label><input id="account-confirm" type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} required minLength={8} maxLength={128}/></>}
          </>}
          {error && <p className="access-error" role="alert">{error}</p>}
          <button className="access-submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={18}/> : <>{setup ? '创建管理员并进入' : guest ? '以访客身份进入' : registering ? '注册并开始学习' : '登录学习'}<ArrowRight size={18}/></>}</button>
          <p className="access-remember">{guest ? '想长期保留学习记录，可以注册自己的账号' : '登录状态保留 7 天 · 忘记密码请联系管理员'}</p>
        </form>
      </>}
      <div className="access-footer"><span/>循着教材，让理解慢慢生长<span/></div>
    </section>
  </main>;
}
