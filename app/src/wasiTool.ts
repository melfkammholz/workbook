// A command-line checker in a Web Worker (runtime/wasi/worker.mjs), behind promises. One request runs at a time; a newer
// request of the same kind replaces one that has not started yet. A run that takes too long terminates the worker; the
// next request starts a new one. Nothing else to start: the modules are about 1 MB and compile in a moment.

/** What one run of the checker printed. */
export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

type Out = { id: number; result: RunResult } | { id: number; error: string };

interface Job {
  kind: string;
  args: string[];
  files: Record<string, string>;
  timeout: number;
  resolve: (r: Out | null) => void;
}

export class WasiTool {
  #name: string;
  #base: URL;
  #worker: Worker | null = null;
  #next = 1;
  #running: { id: number; job: Job; timer: ReturnType<typeof setTimeout> } | null = null;
  #pending: Job[] = [];

  /** `name`: the program; its files are in `runtime/<dir>/`, with `<name>.wasm` among them. */
  constructor(name: string, dir: string) {
    this.#name = name;
    this.#base = new URL(`./runtime/${dir}/`, document.baseURI);
  }

  /** Runs the program with the texts as files in /work. Null when a newer request of this kind replaced it. */
  async run(kind: string, args: string[], files: Record<string, string>, timeout: number): Promise<RunResult | { error: string } | null> {
    const out = await new Promise<Out | null>((resolve) => {
      for (const old of this.#pending.filter((j) => j.kind === kind)) old.resolve(null);
      this.#pending = this.#pending.filter((j) => j.kind !== kind);
      this.#pending.push({ kind, args: [this.#name, ...args], files, timeout, resolve });
      this.#pump();
    });
    return out && ('error' in out ? { error: out.error } : out.result);
  }

  #ensure(): Worker {
    if (this.#worker) return this.#worker;
    const w = new Worker(new URL('worker.mjs', this.#base), { type: 'module' });
    w.onmessage = (e: MessageEvent<Out>) => this.#finish(e.data.id, e.data);
    w.onerror = (e) => {
      this.#restart();
      if (this.#running) this.#finish(this.#running.id, { id: this.#running.id, error: e.message || `${this.#name} stopped.` });
    };
    // Its answer has an id no job waits for; if loading fails, the first request says why.
    w.postMessage({ id: this.#next++, url: new URL(`${this.#name}.wasm`, this.#base).href });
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
    }, job.timeout);
    this.#running = { id, job, timer };
    this.#ensure().postMessage({ id, args: job.args, files: job.files });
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
