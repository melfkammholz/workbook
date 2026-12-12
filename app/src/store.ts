// The student's work, in IndexedDB: one record per item id. Read once at start into memory, written back shortly
// after each change. Components subscribe to the ids they show.
import { openDB, type IDBPDatabase } from 'idb';
import { useCallback, useSyncExternalStore } from 'react';
import type { Status } from './i18n.ts';

export interface ItemState {
  status: Status;
  /** The written answer. */
  answer: string;
  /** The student's code, by file path (for a scratch editor: "Scratch.hs"). */
  files: Record<string, string>;
  /** How many hints are open. */
  hints: number;
  /** The sample answer was opened at some point. */
  sampleSeen: boolean;
  /** Checklists: per question id. */
  ratings: Record<string, { rating: number; note: string }>;
  updated: number;
}

export const emptyState = (): ItemState => ({ status: 'todo', answer: '', files: {}, hints: 0, sampleSeen: false, ratings: {}, updated: 0 });

const STORE = 'items';
let db: IDBPDatabase | null = null;
const items = new Map<string, ItemState>();
const listeners = new Set<() => void>();
const dirty = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let version = 0;

/** One database per workbook: a site path can hold only one workbook. */
export async function openStore(): Promise<void> {
  const name = `workbook:${location.pathname.replace(/[^/]*$/, '')}`;
  db = await openDB(name, 1, {
    upgrade(d) {
      d.createObjectStore(STORE);
    },
  });
  const keys = await db.getAllKeys(STORE);
  const values = await db.getAll(STORE);
  keys.forEach((k, i) => items.set(String(k), { ...emptyState(), ...values[i] }));
  addEventListener('pagehide', flush);
}

function flush() {
  clearTimeout(timer);
  if (!db || !dirty.size) return;
  const tx = db.transaction(STORE, 'readwrite');
  for (const id of dirty) tx.store.put(items.get(id), id);
  dirty.clear();
  // Commit now rather than when the task ends: on pagehide the page may be gone before that.
  tx.commit();
}

export function getItem(id: string): ItemState {
  return items.get(id) ?? emptyState();
}

export function updateItem(id: string, f: (s: ItemState) => Partial<ItemState>): void {
  const cur = getItem(id);
  items.set(id, { ...cur, ...f(cur), updated: Date.now() });
  dirty.add(id);
  version++;
  for (const l of listeners) l();
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The item's state, re-rendering when it changes. */
export function useItem(id: string): [ItemState, (f: (s: ItemState) => Partial<ItemState>) => void] {
  const state = useSyncExternalStore(subscribe, () => items.get(id) ?? EMPTY);
  const update = useCallback((f: (s: ItemState) => Partial<ItemState>) => updateItem(id, f), [id]);
  return [state, update];
}
const EMPTY = emptyState();

/** Re-renders on any change, e.g. for status rings in lists. */
export function useStoreVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

// A backup of the student's work as a file: to move it to another browser, or to keep it.

const FORMAT = 'workbook-progress';

export interface Backup {
  format: typeof FORMAT;
  version: 1;
  /** The course's title, to warn when a file is from another workbook. */
  course: string;
  exported: string;
  items: Record<string, ItemState>;
}

export function makeBackup(course: string): Backup {
  flush();
  const out: Record<string, ItemState> = {};
  for (const [id, s] of items) out[id] = s;
  return { format: FORMAT, version: 1, course, exported: new Date().toISOString(), items: out };
}

const STATUSES = new Set(['todo', 'progress', 'done', 'review']);
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const strings = (x: unknown) => isRecord(x) && Object.values(x).every((v) => typeof v === 'string');

/** The backup in a file's text, or null if it is not one. Fields it does not know are dropped. */
export function readBackup(text: string): Backup | null {
  let b: unknown;
  try {
    b = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(b) || b['format'] !== FORMAT || b['version'] !== 1 || !isRecord(b['items'])) return null;
  const out: Record<string, ItemState> = {};
  for (const [id, v] of Object.entries(b['items'])) {
    if (!isRecord(v)) return null;
    const s = emptyState();
    if (typeof v['status'] === 'string' && STATUSES.has(v['status'])) s.status = v['status'] as ItemState['status'];
    if (typeof v['answer'] === 'string') s.answer = v['answer'];
    if (strings(v['files'])) s.files = v['files'] as Record<string, string>;
    if (typeof v['hints'] === 'number') s.hints = v['hints'];
    if (typeof v['sampleSeen'] === 'boolean') s.sampleSeen = v['sampleSeen'];
    if (isRecord(v['ratings']))
      for (const [q, r] of Object.entries(v['ratings']))
        if (isRecord(r) && typeof r['rating'] === 'number') s.ratings[q] = { rating: r['rating'], note: typeof r['note'] === 'string' ? r['note'] : '' };
    if (typeof v['updated'] === 'number') s.updated = v['updated'];
    out[id] = s;
  }
  return { format: FORMAT, version: 1, course: typeof b['course'] === 'string' ? b['course'] : '', exported: typeof b['exported'] === 'string' ? b['exported'] : '', items: out };
}

/** Replaces all of the student's work in this browser with the backup's. */
export async function restoreBackup(b: Backup): Promise<void> {
  clearTimeout(timer);
  dirty.clear();
  if (db) {
    const tx = db.transaction(STORE, 'readwrite');
    await tx.store.clear();
    for (const [id, s] of Object.entries(b.items)) await tx.store.put(s, id);
    await tx.done;
  }
  items.clear();
  for (const [id, s] of Object.entries(b.items)) items.set(id, s);
  version++;
  for (const l of listeners) l();
}
