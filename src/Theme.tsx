import { createContext, useContext, useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, Palette } from 'lucide-react';
import { scopedStorage, useAccount } from './AccountContext';

export const themes = [
  { id: 'default', name: '原貌', description: '暖纸书卷 · 沉静阅读', sidebar: '#fcfbf7', canvas: '#f2f0e9', accent: '#1d5342', hero: '#f5f2e8' },
  { id: 'forest', name: '森林', description: '深林浓绿 · 向上生长', sidebar: '#123e30', canvas: '#f6f5ef', accent: '#c7f32a', hero: '#194c37' },
  { id: 'dew', name: '晨露', description: '清晨浅绿 · 轻盈专注', sidebar: '#ffffff', canvas: '#f7f9f4', accent: '#c0eb2b', hero: '#f2f7df' },
] as const;
export type ThemeId = typeof themes[number]['id'];
export const defaultTheme: ThemeId = 'forest';
export const themeStorageKey = 'appearance-theme';
export function readTheme(value: string | null): ThemeId {
  return themes.find(theme => theme.id === value)?.id || defaultTheme;
}
const ThemeContext = createContext<{ theme: ThemeId; setTheme: (theme: ThemeId) => void }>({ theme: defaultTheme, setTheme: () => {} });
export const useTheme = () => useContext(ThemeContext);

/** Mounted inside the keyed account provider, so preferences never carry to another account. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const userId = useAccount().user?.id || 'local';
  const [theme, updateTheme] = useState<ThemeId>(() => readTheme(scopedStorage(userId).getItem(themeStorageKey)));
  const setTheme = (value: ThemeId) => {
    const next = readTheme(value);
    scopedStorage(userId).setItem(themeStorageKey, next);
    updateTheme(next);
  };
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === `mindsprout-user:${userId}:${themeStorageKey}` || event.key === null) {
        updateTheme(readTheme(scopedStorage(userId).getItem(themeStorageKey)));
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [userId]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'forest' ? '#123e30' : theme === 'dew' ? '#f7f9f4' : '#1c6758';
    return () => {
      document.documentElement.dataset.theme = defaultTheme;
      if (meta) meta.content = '#123e30';
    };
  }, [theme]);
  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  const index = themes.findIndex(option => option.id === theme);
  const next = themes[(index + 1) % themes.length];
  return <>
    <button className="icon-button theme-switcher" aria-label={`切换主题，当前${themes[index].name}，切换为${next.name}`} title={`当前：${themes[index].name} · 切换为${next.name}`} onClick={() => setTheme(next.id)}><Palette size={20}/></button>
    <span className="theme-announcement" role="status" aria-live="polite">当前主题：{themes[index].name}</span>
  </>;
}

export function ThemePicker() {
  const { theme, setTheme } = useTheme();
  return <fieldset className="appearance-settings"><legend><Palette size={18}/>外观主题</legend>
    <p className="theme-help">换一种心情，继续生长。</p>
    <div className="theme-options" role="group" aria-label="外观主题">{themes.map(option => <button type="button" key={option.id} className="theme-option" aria-pressed={theme === option.id} aria-label={`${option.name}主题`} onClick={() => setTheme(option.id)}>
      <span className="theme-preview" style={{ '--preview-sidebar': option.sidebar, '--preview-canvas': option.canvas, '--preview-accent': option.accent, '--preview-hero': option.hero } as CSSProperties} aria-hidden="true"><span className="theme-preview-sidebar"><i/><i/><i/></span><span className="theme-preview-content"><span className="theme-preview-hero"><i/></span><span className="theme-preview-cards"><i/><i/><i/></span></span></span>
      <span className="theme-option-name">{option.name}{theme === option.id && <Check size={15}/>}</span><small>{option.description}</small>
    </button>)}</div>
  </fieldset>;
}
