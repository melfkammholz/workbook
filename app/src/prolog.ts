// SWI-Prolog in the browser (runtime/prolog/worker.js), with the same interface as haskell.ts. It is small (~2 MB
// compressed) and ready in well under a second, so it starts as soon as a Prolog exercise is open.
//
// A watchdog guards every call: one that does not answer in time (an endless query: the REPL has no step limit) or
// that the student stops terminates the Worker; a fresh one starts, and the REPL loads the student's files again on
// its next use. Tests have their own limit inside Prolog (an inference count per test, see workbook_check.pl).
import { useSyncExternalStore } from 'react';
import type { Code } from '../../src/types.ts';
import type { OnOutput, ReplLoad, ReplResult, RuntimeState, TestResult, TestRun } from './haskell.ts';

const WORKER = new URL('./runtime/prolog/worker.js', document.baseURI);

let state: RuntimeState = { state: 'off' };
const listeners = new Set<() => void>();
const setState = (s: RuntimeState) => {
  state = s;
  for (const l of listeners) l();
};
export const useRuntimeState = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

/** Prolog starts without asking: it is cheap. */
export const startedBefore = () => true;

interface Reply {
  ok?: boolean;
  output?: string;
  error?: string;
  timedOut?: boolean;
  interrupted?: boolean;
}

class PrologWorker {
  #worker: Worker | null = null;
  #ready: Promise<void> | null = null;
  #seq = 0;
  #pending = new Map<number, (r: Reply) => void>();

  ready(): Promise<void> {
    this.#ready ??= this.#spawn();
    return this.#ready;
  }

  #spawn(): Promise<void> {
    const w = new Worker(WORKER);
    this.#worker = w;
    w.onmessage = ({ data }: MessageEvent<Reply & { id: number }>) => {
      const p = this.#pending.get(data.id);
      this.#pending.delete(data.id);
      p?.(data);
    };
    return this.#send('init', {}, 60000).then((r) => {
      if (!r.ok) throw new Error(r.error ?? (r.timedOut ? 'Prolog did not start in time' : 'Prolog did not start'));
    });
  }

  /** Ends the current worker and starts another; whatever it had loaded is gone. */
  restart(): Promise<void> {
    this.#worker?.terminate();
    for (const p of this.#pending.values()) p({ ok: false, interrupted: true });
    this.#pending.clear();
    replLoaded = null;
    setState({ state: 'restarting' });
    this.#ready = this.#spawn().then(
      () => setState({ state: 'ready' }),
      (e: unknown) => {
        this.#ready = null;
        setState({ state: 'failed', error: String((e as Error)?.message ?? e) });
        throw e;
      },
    );
    this.#ready.catch(() => {});
    return this.#ready;
  }

  #send(op: string, args: object, timeoutMs: number, signal?: AbortSignal): Promise<Reply> {
    const id = ++this.#seq;
    const w = this.#worker!;
    return new Promise((resolve) => {
      let finished = false;
      const finish = (r: Reply) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(r);
      };
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        finish({ ok: false, timedOut: true });
        if (this.#worker === w) void this.restart().catch(() => {});
      }, timeoutMs);
      const onAbort = () => {
        this.#pending.delete(id);
        finish({ ok: false, interrupted: true });
        if (this.#worker === w) void this.restart().catch(() => {});
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#pending.set(id, finish);
      w.postMessage({ id, op, ...args });
    });
  }

  async call(op: string, args: object, timeoutMs: number, signal?: AbortSignal): Promise<Reply> {
    await this.ready();
    if (signal?.aborted) return { ok: false, interrupted: true };
    return this.#send(op, args, timeoutMs, signal);
  }
}

let runtime: PrologWorker | null = null;
let started: Promise<PrologWorker> | null = null;

/** Starts Prolog if it is not running yet. */
export function start(): Promise<PrologWorker> {
  started ??= (async () => {
    setState({ state: 'booting' });
    runtime = new PrologWorker();
    try {
      await runtime.ready();
      setState({ state: 'ready' });
      return runtime;
    } catch (e) {
      started = null;
      setState({ state: 'failed', error: String((e as Error)?.message ?? e) });
      throw e;
    }
  })();
  return started;
}

// One worker for tests and REPL: one thing at a time.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {
  const next = queue.then(f, f);
  queue = next.catch(() => {});
  return next;
}

const DIAG = '@@WB-DIAG@@';

/** A diagnostic line of workbook_load.pl, as a message in the style of a compiler. */
function diagnostic(line: string, rename: Record<string, string> = {}): { error: boolean; text: string } {
  const [severity = 'error', file = '', l = '1', col = '0', ...rest] = line.slice(DIAG.length).split('\t');
  const name = file.replace(/^\/work\//, '');
  const shown = rename[name] ?? name;
  const message = rest.join('\t').split('\x01').map((s) => s.trimEnd());
  const where = shown ? `${shown}:${l}${col !== '0' ? `:${col}` : ''}: ` : '';
  // SWI's own text often starts with the place again: "/work/Peano.pl:3:5: Syntax error: …".
  message[0] = (message[0] ?? '').replace(/^(\/work\/)?[^\s:]+:\d+(:\d+)?:\s*/, '');
  const [first = '', ...more] = message;
  return { error: severity === 'error', text: `${where}${severity}: ${first}${more.length ? '\n' + more.map((m) => `    ${m}`).join('\n') : ''}` };
}

/** Diagnostics and other output of a load, apart. */
function readLoad(output: string, rename?: Record<string, string>) {
  const diags: string[] = [];
  const other: string[] = [];
  let errors = false;
  for (const line of output.split('\n')) {
    if (line.startsWith(DIAG)) {
      const d = diagnostic(line, rename);
      errors ||= d.error;
      diags.push(d.text);
    } else if (line.trim()) other.push(line);
  }
  return { errors, diagnostics: diags.join('\n'), other: other.join('\n') };
}

const stoppedRun = (): TestRun => ({ compiled: true, diagnostics: '', results: [], stdout: '', problem: null, timedOut: false, stopped: true });

/** Runs the tests: a fresh Prolog loads the student's files and the exercise's check facts. */
export const runTests = (code: Code, files: Record<string, string>, signal?: AbortSignal): Promise<TestRun> =>
  serial(async () => {
    if (signal?.aborted) return stoppedRun();
    const rt = await start();
    const all: Record<string, string> = {};
    for (const s of code.support) all[s.path] = s.text;
    Object.assign(all, files);
    const r = await rt.call('test', { files: all, check: code.check!.text, targets: [...code.support.map((s) => s.path), ...Object.keys(files)] }, 60000, signal);
    if (r.interrupted) return stoppedRun();
    if (r.timedOut) return { compiled: true, diagnostics: '', results: [], stdout: '', problem: null, timedOut: true };
    if (!r.ok) return { compiled: true, diagnostics: '', results: [], stdout: '', problem: r.error ?? 'Prolog failed', timedOut: false };
    const output = r.output ?? '';
    const marker = output.indexOf('@@WB-TESTS@@');
    const before = readLoad(marker < 0 ? output : output.slice(0, marker));
    if (marker < 0) return { compiled: false, diagnostics: before.diagnostics, results: [], stdout: before.other, problem: null, timedOut: false };
    const results: TestResult[] = [];
    const plain: string[] = [];
    const testDiags: string[] = [];
    for (const line of output.slice(marker + '@@WB-TESTS@@'.length).split('\n')) {
      if (line.startsWith('@@WB@@')) {
        try {
          results.push(JSON.parse(line.slice(6)) as TestResult);
        } catch {
          /* a half-written line */
        }
      } else if (line.startsWith(DIAG)) testDiags.push(diagnostic(line, { 'wb_tests.pl': code.check!.path }).text);
      else plain.push(line);
    }
    const testsBroken = results.length === 0 && testDiags.length > 0;
    return {
      compiled: true,
      testsBroken,
      diagnostics: before.diagnostics,
      results,
      stdout: [before.other, plain.join('\n').trim()].filter(Boolean).join('\n'),
      problem: testsBroken ? testDiags.join('\n') : null,
      timedOut: false,
    };
  });

/** What the REPL has loaded now; null after a restart. */
let replLoaded: { key: string; result: ReplLoad } | null = null;

async function replLoad(code: Code, files: Record<string, string>): Promise<ReplLoad> {
  const key = JSON.stringify([code.support.map((s) => s.path), files]);
  if (replLoaded?.key === key) return replLoaded.result;
  const rt = await start();
  const all: Record<string, string> = {};
  for (const s of code.support) all[s.path] = s.text;
  Object.assign(all, files);
  const r = await rt.call('load', { files: all, targets: Object.keys(all) }, 10000);
  if (r.interrupted) return { ok: false, messages: '' };
  if (!r.ok) return { ok: false, messages: r.timedOut ? 'timeout' : (r.error ?? '') };
  const l = readLoad(r.output ?? '');
  const result = { ok: !l.errors, messages: [l.diagnostics, l.other].filter(Boolean).join('\n') };
  replLoaded = { key, result };
  return result;
}

/** Loads the student's files into the REPL, unless they are loaded as they are already. */
export const loadRepl = (code: Code, files: Record<string, string>, _main: string): Promise<ReplLoad> => serial(() => replLoad(code, files));

/** Runs one query (`member(X, [a,b]).`), after loading the files if they changed. */
export function replExec(code: Code, files: Record<string, string>, _main: string, input: string, signal?: AbortSignal, _onOutput?: OnOutput): Promise<ReplResult> {
  return serial(async () => {
    const load = await replLoad(code, files);
    if (signal?.aborted) return { load, out: '', err: '', error: '', timedOut: false, stopped: true };
    if (!load.ok) return { load, out: '', err: '', error: '', timedOut: false, stopped: false };
    const rt = await start();
    const r = await rt.call('query', { line: input }, 10000, signal);
    const out: string[] = [];
    const err: string[] = [];
    for (const line of (r.output ?? '').split('\n')) (/^(ERROR|Warning):/.test(line) ? err : out).push(line);
    return {
      load,
      out: out.join('\n').trim(),
      err: err.join('\n').trim(),
      error: r.ok || r.timedOut || r.interrupted ? '' : (r.error ?? ''),
      timedOut: !!r.timedOut,
      stopped: !!r.interrupted,
    };
  });
}
