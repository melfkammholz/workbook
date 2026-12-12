// Offline use: registers the service worker the build writes (sw.js), tells when a new version waits, and asks it
// to keep the Haskell runtime once that has started. Not in `workbook dev`, which has no sw.js.
import { useSyncExternalStore } from 'react';

export interface OfflineState {
  /** False where service workers cannot run (dev server, file://, some private windows). */
  supported: boolean;
  /** The app is cached: it opens without a network. */
  app: boolean;
  /** The Haskell runtime is cached too. */
  runtime: boolean;
  /** The Prolog runtime is cached (with the app, when it installs). */
  prolog: boolean;
  /** A new version is installed and waits for a reload. */
  update: boolean;
}

let state: OfflineState = { supported: false, app: false, runtime: false, prolog: false, update: false };
const listeners = new Set<() => void>();
const set = (s: Partial<OfflineState>) => {
  state = { ...state, ...s };
  for (const l of listeners) l();
};
export const useOffline = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

let registration: ServiceWorkerRegistration | null = null;

/** Sends a message to the active worker and waits for its answer. */
async function ask<T>(message: object): Promise<T | null> {
  const sw = (await navigator.serviceWorker.ready).active;
  if (!sw) return Promise.resolve(null);
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => resolve(e.data as T);
    sw.postMessage(message, [ch.port2]);
  });
}

async function refresh() {
  const s = await ask<{ runtimes: Record<string, boolean> }>({ type: 'status' });
  if (s) set({ app: true, runtime: !!s.runtimes['haskell'], prolog: !!s.runtimes['prolog'] });
}

export async function registerOffline(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  set({ supported: true });
  try {
    registration = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
  } catch (e) {
    console.warn('offline use is not available:', e);
    set({ supported: false });
    return;
  }
  const reg = registration;
  const waiting = () => set({ update: !!reg.waiting && !!navigator.serviceWorker.controller });
  waiting();
  reg.addEventListener('updatefound', () => {
    const sw = reg.installing;
    sw?.addEventListener('statechange', () => {
      if (sw.state === 'installed') waiting();
      // The first install: the app is cached now. Ask the browser to keep it and the student's work.
      if (sw.state === 'activated') {
        refresh();
        navigator.storage?.persist?.();
      }
    });
  });
  await navigator.serviceWorker.ready;
  refresh();
  // Look for a new version when the student comes back to the tab.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {});
  });
}

/** Switches to the waiting version: the page reloads. */
export function applyUpdate(): void {
  const sw = registration?.waiting;
  if (!sw) return location.reload();
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  sw.postMessage({ type: 'skip-waiting' });
}

/** Keeps the Haskell runtime for offline use; called once it has started (its files are fresh in the HTTP cache). */
export async function keepRuntime(): Promise<void> {
  if (!state.supported || state.runtime) return;
  // On the first visit Haskell may start before the worker is ready to keep it.
  await ask({ type: 'cache-runtime', runtime: 'haskell' });
  await refresh();
}
