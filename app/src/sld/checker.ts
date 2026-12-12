// sldcheck in a Web Worker (runtime/sld/worker.mjs), behind promises. After sldcheck's own web page
// (web/src/checker/index.ts). One request runs at a time; a newer request of the same mode replaces one that has not
// started yet (it comes to `superseded`). A run that takes too long terminates the worker; the next request starts a
// new one. Nothing else to start: the module is about 1 MB and compiles in a moment.
import { outcomeOf, type SldOutcome, type RunResult } from './parse.ts';

export type CheckOutcome = SldOutcome | { kind: 'superseded' };

type Out = { id: number; result: RunResult } | { id: number; error: string };
type Mode = 'tree' | 'check';

interface Job {
  mode: Mode;
  tree: string;
  program: string;
  resolve: (r: Out | null) => void;
}

const BASE = new URL('./runtime/sld/', document.baseURI);
const TIMEOUT: Record<Mode, number> = { tree: 10_000, check: 30_000 };

class Checker {
  #worker: Worker | null = null;
  #next = 1;
  #running: { id: number; job: Job; timer: ReturnType<typeof setTimeout> } | null = null;
  #pending: Job[] = [];

  /** `tree` reads the tree for drawing it; `check` checks it against the program. */
  async run(mode: Mode, tree: string, program: string): Promise<CheckOutcome> {
    const out = await new Promise<Out | null>((resolve) => {
      for (const old of this.#pending.filter((j) => j.mode === mode)) old.resolve(null);
      this.#pending = this.#pending.filter((j) => j.mode !== mode);
      this.#pending.push({ mode, tree, program, resolve });
      this.#pump();
    });
    if (!out) return { kind: 'superseded' };
    if ('error' in out) return { kind: 'failed', message: out.error };
    return outcomeOf(mode, out.result);
  }

  #ensure(): Worker {
    if (this.#worker) return this.#worker;
    const w = new Worker(new URL('worker.mjs', BASE), { type: 'module' });
    w.onmessage = (e: MessageEvent<Out>) => this.#finish(e.data.id, e.data);
    w.onerror = (e) => {
      this.#restart();
      if (this.#running) this.#finish(this.#running.id, { id: this.#running.id, error: e.message || 'sldcheck stopped.' });
    };
    // Its answer has an id no job waits for; if loading fails, the first request says why.
    w.postMessage({ id: this.#next++, url: new URL('sldcheck.wasm', BASE).href });
    this.#worker = w;
    return w;
  }

  #pump(): void {
    if (this.#running) return;
    const job = this.#pending.shift();
    if (!job) return;
    const id = this.#next++;
    const timer = setTimeout(() => {
      this.#restart();
      this.#finish(id, { id, error: 'The check took too long and was stopped.' });
    }, TIMEOUT[job.mode]);
    this.#running = { id, job, timer };
    this.#ensure().postMessage({ id, mode: job.mode, tree: job.tree, program: job.program });
  }

  #finish(id: number, out: Out): void {
    if (this.#running?.id !== id) return;
    clearTimeout(this.#running.timer);
    const { job } = this.#running;
    this.#running = null;
    job.resolve(out);
    this.#pump();
  }

  #restart(): void {
    this.#worker?.terminate();
    this.#worker = null;
  }
}

let checker: Checker | null = null;
/** The one checker of the page, made on first use. */
export const sldcheck = (): Checker => (checker ??= new Checker());
