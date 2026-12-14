// GHC in the browser, behind the runtime of runtime/haskell (a Worker with a watchdog). Started on first use only:
// it downloads ~50 MB the first time and takes a few seconds to start.
import { useSyncExternalStore } from 'react';
import type { Code } from '../../src/types.ts';
import { keepRuntime } from './offline.ts';

interface RuntimeResult {
  ok?: boolean;
  code?: number;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  crashed?: boolean;
  interrupted?: boolean;
  error?: string;
}
interface HaskellRuntime {
  ready(): Promise<unknown>;
  load(files: Record<string, string>, args: string, target: string, o?: { timeoutMs?: number; signal?: AbortSignal }): Promise<RuntimeResult>;
  exec(input: string, o?: { timeoutMs?: number; signal?: AbortSignal; onOutput?: OnOutput; onInput?: () => void }): Promise<RuntimeResult>;
  input(text: string | null): void;
}

/** Called with each line a call prints, as it prints it. */
export type OnOutput = (stream: 'stdout' | 'stderr', text: string) => void;

export type RuntimeState = { state: 'off' } | { state: 'booting' } | { state: 'ready' } | { state: 'restarting' } | { state: 'failed'; error: string };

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

const BASE = new URL('./runtime/haskell/', document.baseURI);

/** True once Haskell has started in this browser before: its files are cached, so starting again is cheap. */
export const startedBefore = () => !!localStorage.getItem('wb-ghc-booted');

// One interpreter, used by tests and REPL alike: one thing at a time.
let queue: Promise<unknown> = Promise.resolve();
/**
 * Runs f after the jobs before it. With a signal, aborting it stops the job: one still waiting settles with stopped()
 * at once and is skipped; the one running gives up by itself, its call to the interpreter being interrupted (which
 * restarts the interpreter).
 */
function serial<T>(f: () => Promise<T>, signal?: AbortSignal, stopped?: () => T): Promise<T> {
  let running = false;
  const job = () => {
    if (signal?.aborted) return stopped!();
    running = true;
    return f();
  };
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  if (!signal) return next;
  const skipped = new Promise<T>((resolve) => signal.addEventListener('abort', () => !running && resolve(stopped!()), { once: true }));
  return Promise.race([next, skipped]);
}

/** Haskell, once started; null if the signal is aborted first. */
const startUnless = (signal?: AbortSignal): Promise<HaskellRuntime | null> =>
  signal ? Promise.race([start(), new Promise<null>((resolve) => (signal.aborted ? resolve(null) : signal.addEventListener('abort', () => resolve(null), { once: true })))]) : start();

/** What the REPL has loaded now; null after anything else was loaded. */
let replLoaded: { key: string; result: ReplLoad } | null = null;
let runtime: Promise<HaskellRuntime> | null = null;
const libFiles = new Map<string, Promise<string>>();

/** Starts Haskell if it is not running yet. */
export function start(): Promise<HaskellRuntime> {
  runtime ??= (async () => {
    setState({ state: 'booting' });
    try {
      const mod = await import(/* @vite-ignore */ new URL('runtime.mjs', BASE).href);
      const rt: HaskellRuntime = new mod.HaskellRuntime({
        timeoutMs: 20000,
        onStatus: (s: { state: string }) => {
          // A restarted interpreter has nothing loaded.
          if (s.state === 'restarting') replLoaded = null;
          setState(s.state === 'restarting' ? { state: 'restarting' } : { state: 'ready' });
        },
      });
      await rt.ready();
      localStorage.setItem('wb-ghc-booted', '1');
      setState({ state: 'ready' });
      keepRuntime().catch(() => {});
      return rt;
    } catch (e) {
      runtime = null;
      setState({ state: 'failed', error: String((e as Error)?.message ?? e) });
      throw e;
    }
  })();
  return runtime;
}

/** A file of the test library (`assets/haskell`), fetched once. */
const libText = (file: string) => {
  let text = libFiles.get(file);
  if (!text) {
    text = fetch(new URL(`lib/${file}`, BASE)).then((r) => {
      if (!r.ok) throw new Error(`${file} not found`);
      return r.text();
    });
    text.catch(() => libFiles.delete(file));
    libFiles.set(file, text);
  }
  return text;
};

/**
 * A check that imports Workbook.Console tests console IO: it gets the module, and in place of base's Prelude and
 * System.IO test-only ones whose console functions it can script. Only in test runs, so the student's code is plain
 * IO code that never sees them.
 */
const usesConsole = (check: string) => /^import\s+(qualified\s+)?Workbook\.Console\b/m.test(check);
const CONSOLE_LIB: Record<string, string> = {
  'Workbook/Console.hs': 'Workbook/Console.hs',
  'Prelude.hs': 'Workbook/Shadow/Prelude.hs',
  'System/IO.hs': 'Workbook/Shadow/System/IO.hs',
  'Control/Concurrent.hs': 'Workbook/Shadow/Control/Concurrent.hs',
};

const ARGS = ['-v0', '-ferror-spans', '-fdiagnostics-color=never', '-Wno-x-partial'];
const CHECK_MAIN = 'CheckMain.hs';

export interface TestResult {
  name: string;
  status: 'pass' | 'fail' | 'error' | 'timeout';
  message: string;
}

export interface TestRun {
  /** The student's code compiled. */
  compiled: boolean;
  /** GHC's messages about the student's code. */
  diagnostics: string;
  results: TestResult[];
  /** What the student's code printed. */
  stdout: string;
  /** Something went wrong that is not (only) the student's code. */
  problem: string | null;
  /** The student's code compiles, but the tests do not compile with it. */
  testsBroken?: boolean;
  timedOut: boolean;
  /** The student stopped the run. */
  stopped?: boolean;
}

/** GHC's messages, split per file. */
const errorFiles = (stderr: string) =>
  new Set([...stderr.matchAll(/^([^\s:][^:\n]*\.hs):\(?\d+[,:]\d+[^\n]*?\berror\b/gm)].map((m) => m[1]!.replace(/^.*?\/work\//, '')));

/** GHC's messages with the runtime's working directory taken off the paths. */
const cleanPaths = (s: string) => s.replace(/(^|\s)\/tmp\/work\//gm, '$1');

const stoppedRun = (): TestRun => ({ compiled: true, diagnostics: '', results: [], stdout: '', problem: null, timedOut: false, stopped: true });

/** Runs the tests. Aborting the signal stops them. */
export const runTests = (code: Code, files: Record<string, string>, signal?: AbortSignal) =>
  serial(() => testRun(code, files, signal), signal, stoppedRun);

async function testRun(code: Code, files: Record<string, string>, signal?: AbortSignal): Promise<TestRun> {
  const rt = await startUnless(signal);
  if (!rt) return stoppedRun();
  replLoaded = null;
  const all: Record<string, string> = { 'Workbook/Check.hs': await libText('Workbook/Check.hs'), [CHECK_MAIN]: code.check!.text };
  if (usesConsole(code.check!.text)) for (const [at, file] of Object.entries(CONSOLE_LIB)) all[at] = await libText(file);
  for (const s of code.support) all[s.path] = s.text;
  Object.assign(all, files);
  if (signal?.aborted) return stoppedRun();
  const load = await rt.load(all, [...ARGS, ...code.options].join(' '), CHECK_MAIN, { timeoutMs: 60000, signal });
  const stderr = cleanPaths(load.stderr ?? '');
  if (load.interrupted || signal?.aborted) return stoppedRun();
  if (load.timedOut) return { compiled: false, diagnostics: '', results: [], stdout: '', problem: null, timedOut: true };
  if (!load.ok) {
    const bad = errorFiles(stderr);
    const studentErrors = [...bad].some((f) => f in files);
    // Errors only in the tests: often a name or type differs from what the task asks for.
    const problem = studentErrors ? null : stderr.trim() || load.error || 'load failed';
    return { compiled: !studentErrors, testsBroken: !studentErrors, diagnostics: studentErrors ? stderr : '', results: [], stdout: '', problem, timedOut: false };
  }
  const run = await rt.exec('main', { timeoutMs: 60000, signal });
  if (run.interrupted) return { ...stoppedRun(), stdout: parseMarked(run.stdout ?? '').plain };
  const { results, plain } = parseMarked(run.stdout ?? '');
  const problem = run.timedOut ? null : results.length === 0 ? (run.stderr ?? '').trim() || null : null;
  return { compiled: true, diagnostics: stderr, results, stdout: plain, problem, timedOut: !!run.timedOut };
}

function parseMarked(stdout: string): { results: TestResult[]; plain: string } {
  const results: TestResult[] = [];
  const plain: string[] = [];
  for (const line of stdout.split('\n')) {
    if (line.startsWith('@@WB@@')) {
      try {
        results.push(JSON.parse(line.slice(6)));
      } catch {
        /* a half-written line */
      }
    } else plain.push(line);
  }
  return { results, plain: plain.join('\n').trim() };
}

export interface ReplLoad {
  ok: boolean;
  messages: string;
}

/**
 * Loads the student's files for the REPL, `main` being the module to bring into scope, unless the REPL has exactly
 * these loaded already: cheap to call on every change. A file without a module header is loaded as is: GHC then calls
 * it Main, and the REPL does not need a `main`.
 */
export const loadRepl = (code: Code, files: Record<string, string>, main: string) => serial(() => replLoad(code, files, main));

async function replLoad(code: Code, files: Record<string, string>, main: string, signal?: AbortSignal): Promise<ReplLoad> {
  const key = JSON.stringify([main, code.options, code.support.map((s) => s.path), files]);
  if (replLoaded?.key === key) return replLoaded.result;
  const rt = await startUnless(signal);
  if (!rt) return { ok: false, messages: '' };
  const all: Record<string, string> = {};
  for (const s of code.support) all[s.path] = s.text;
  Object.assign(all, files);
  const r = await rt.load(all, [...ARGS, ...code.options].join(' '), main, { signal });
  if (r.interrupted) {
    replLoaded = null;
    return { ok: false, messages: '' };
  }
  const result = r.timedOut ? { ok: false, messages: 'timeout' } : { ok: !!r.ok, messages: cleanPaths([r.stdout, r.stderr].filter(Boolean).join('\n').trim()) };
  replLoaded = { key, result };
  return result;
}

export interface ReplResult {
  load: ReplLoad;
  out: string;
  err: string;
  /** The runtime's own complaint, not printed by the code. */
  error: string;
  timedOut: boolean;
  /** The student interrupted the evaluation. */
  stopped: boolean;
}

/**
 * Evaluates a line in the REPL, after loading the files if they changed. Aborting the signal interrupts it; onOutput
 * gets what it prints line by line, as it prints it; onInput is called when it waits for a line of stdin.
 */
export function replExec(
  code: Code,
  files: Record<string, string>,
  main: string,
  input: string,
  signal?: AbortSignal,
  onOutput?: OnOutput,
  onInput?: () => void,
): Promise<ReplResult> {
  const stopped = (): ReplResult => ({ load: replLoaded?.result ?? { ok: true, messages: '' }, out: '', err: '', error: '', timedOut: false, stopped: true });
  return serial(
    async () => {
      const load = await replLoad(code, files, main, signal);
      if (signal?.aborted) return stopped();
      if (!load.ok) return { load, out: '', err: '', error: '', timedOut: false, stopped: false };
      const rt = await start();
      const r = await rt.exec(input, { signal, onOutput: onOutput && ((s, text) => onOutput(s, s === 'stderr' ? cleanPaths(text) : text)), ...(onInput && { onInput }) });
      const out = r.stdout ?? '';
      const err = cleanPaths(r.stderr ?? '');
      if (r.interrupted) return { ...stopped(), load, out, err };
      return { load, out, err, error: r.error ?? '', timedOut: !!r.timedOut, stopped: false };
    },
    signal,
    stopped,
  );
}

/** A line for the stdin of the statement the REPL is running (without the newline); null ends its input. */
export function input(text: string | null) {
  void runtime?.then((rt) => rt.input(text));
}
