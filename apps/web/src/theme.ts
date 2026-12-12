import { useSyncExternalStore } from 'react';

/** Light or dark look of the whole app, kept in this browser. */
export type Theme = 'light' | 'dark';

const KEY = 'oversells.theme';
const listeners = new Set<() => void>();

function stored(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'dark' || v === 'light') return v;
  } catch {
    // Private mode: light.
  }
  return 'light';
}

let current: Theme = typeof window === 'undefined' ? 'light' : stored();

/** Puts the theme on <html data-theme="…"> (called once at start-up). */
export function applyTheme(theme: Theme = current) {
  current = theme;
  document.documentElement.dataset.theme = theme;
  for (const fn of listeners) fn();
}

export function setTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Not kept, but still applied.
  }
  applyTheme(theme);
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
}
