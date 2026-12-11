import { createContext, useContext } from 'react';
import type { Account } from '../shared/accounts';

export const AccountContext = createContext<{ user?: Account; onUpdated?: (user: Account) => void }>({});
export const useAccount = () => useContext(AccountContext);
export function scopedStorage(userId: string) {
  const key = (name: string) => `mindsprout-user:${userId}:${name}`;
  return {
    getItem(name: string) { try { return window.localStorage.getItem(key(name)); } catch { return null; } },
    setItem(name: string, value: string) { try { window.localStorage.setItem(key(name), value); } catch { /* Storage is optional. */ } },
    removeItem(name: string) { try { window.localStorage.removeItem(key(name)); } catch { /* Storage is optional. */ } },
  };
}
