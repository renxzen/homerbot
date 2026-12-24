import { useCallback, useEffect, useState } from 'react';

export type UiTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'homerbot_theme';

export function getStoredTheme(): UiTheme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(theme: UiTheme): void {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors (e.g. private mode)
  }
}

export function useTheme(): [UiTheme, (next: UiTheme) => void] {
  const [theme, setThemeState] = useState<UiTheme>(() => getStoredTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        setThemeState(e.newValue === 'light' ? 'light' : 'dark');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((next: UiTheme) => {
    applyTheme(next);
    setThemeState(next);
  }, []);

  return [theme, setTheme];
}
