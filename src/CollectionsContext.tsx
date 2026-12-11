import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CollectionState } from '../shared/achievements';
import { api } from './api';

interface CollectionsContextValue { state?: CollectionState; error: string; refresh: () => Promise<void>; accept: (value: CollectionState) => void }
const Context = createContext<CollectionsContextValue>({ error: '', refresh: async () => {}, accept: () => {} });
export const useCollections = () => useContext(Context);
export function CollectionsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<CollectionState>(), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const current = useRef<CollectionState | undefined>(undefined), mounted = useRef(true);
  const accept = useCallback((next: CollectionState) => {
    if (!mounted.current || (current.current && (next.revision < current.current.revision || next.day < current.current.day))) return;
    current.current = next; setState(next); setError('');
  }, []);
  const refresh = useCallback(async () => {
    try {
      const next = await api<CollectionState>('/api/collections');
      if (!mounted.current) return;
      const previous = current.current;
      if (previous && next.revision >= previous.revision) {
        const seen = new Set(previous.transactions.map(t => t.id));
        const earned = next.transactions.filter(t => !seen.has(t.id) && t.amount > 0).reduce((sum, t) => sum + t.amount, 0);
        const badges = next.achievements.length - previous.achievements.length;
        if (earned || badges > 0) setNotice(`${earned ? `学习有收获，获得 ${earned} 萌芽币` : ''}${badges > 0 ? ` · 解锁 ${badges} 项成就` : ''}`);
      }
      accept(next);
    } catch (e) { if (mounted.current) setError((e as Error).message); }
  }, [accept]);
  useEffect(() => {
    mounted.current = true; void refresh();
    const listener = () => { void refresh(); };
    window.addEventListener('mindsprout-study-changed', listener); window.addEventListener('focus', listener);
    // Refresh the daily allowance at Beijing midnight, even when the page remains open.
    const timer = window.setInterval(() => { if (current.current?.day !== new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())) void refresh(); }, 30000);
    return () => { mounted.current = false; clearInterval(timer); window.removeEventListener('mindsprout-study-changed', listener); window.removeEventListener('focus', listener); };
  }, [refresh]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 6000); return () => clearTimeout(timer); }, [notice]);
  return <Context.Provider value={{ state, error, refresh, accept }}>{children}{notice && <div className="collection-toast" role="status"><span>✦</span>{notice}<button aria-label="关闭学习奖励提示" onClick={() => setNotice('')}>×</button></div>}</Context.Provider>;
}
