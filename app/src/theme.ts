// Light or dark: the system's choice until the student picks one, which is then kept in this browser.
// index.html sets the theme before the first paint with the same rule (`data-theme` on <html>).
import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const KEY = 'wb-theme';
const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function chosen(): Theme | null {
  const s = localStorage.getItem(KEY);
  return s === 'light' || s === 'dark' ? s : null;
}

function current(): Theme {
  return chosen() ?? (system.matches ? 'dark' : 'light');
}

function apply() {
  document.documentElement.dataset.theme = current();
  listeners.forEach((l) => l());
}

export function initTheme() {
  apply();
  system.addEventListener('change', apply);
}

export function setTheme(t: Theme) {
  // Picking what the system shows anyway goes back to following the system.
  if (t === (system.matches ? 'dark' : 'light')) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, t);
  apply();
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    current,
  );
}
