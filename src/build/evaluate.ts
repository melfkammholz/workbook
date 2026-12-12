// Results for the widgets that show computed values (src/widgets/evaluations.ts): the build evaluates their
// expressions with the same GHC the browser runs, in Node. Results are kept on disk, so GHC only starts when a widget
// asks something new.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Evaluation } from '../widgets/evaluations.ts';

const PER_EXPRESSION_MS = 10_000;
const MODULE = 'WbWidget';
/** Part of every cache key: bump it when the way results are worked out changes. */
const VERSION = '1';

type Reply = { type: 'ready' } | { type: 'fatal'; error: string } | { type: 'out' } | { type: 'result'; id: number; result?: { ok?: boolean; code?: number; stdout: string; stderr: string }; error?: string };

class Ghc {
  #worker: Worker;
  #next = 0;
  #pending = new Map<number, (r: Extract<Reply, { type: 'result' }>) => void>();
  ready: Promise<void>;
  loaded: string | null = null;

  constructor(site: string) {
    this.#worker = new Worker(new URL('./ghcHost.ts', import.meta.url), { workerData: { site }, stderr: true, stdout: true });
    this.ready = new Promise((resolve, reject) => {
      this.#worker.on('message', (m: Reply) => {
        if (m.type === 'ready') resolve();
        else if (m.type === 'fatal') reject(new Error(m.error));
        else if (m.type === 'result') {
          this.#pending.get(m.id)?.(m);
          this.#pending.delete(m.id);
        }
      });
      this.#worker.on('error', reject);
    });
  }

  call(op: 'load' | 'exec', args: unknown[], ms: number): Promise<Extract<Reply, { type: 'result' }>> {
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`no answer within ${ms / 1000} s`));
      }, ms);
      this.#pending.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      this.#worker.postMessage({ id, op, args });
    });
  }

  stop() {
    void this.#worker.terminate();
  }
}

export class Evaluator {
  #site: string;
  #cacheFile: string;
  #cache: Record<string, Evaluation>;
  #ghc: Ghc | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #dirty = false;
  /** How many expressions GHC worked out in this build (not from the cache). */
  computed = 0;

  constructor(site: string, cacheFile: string) {
    this.#site = site;
    this.#cacheFile = cacheFile;
    try {
      this.#cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } catch {
      this.#cache = {};
    }
  }

  /** The results in the order asked. Requests run one at a time: each loads its own definitions. */
  evaluate(setup: string, exprs: string[]): Promise<Evaluation[]> {
    const run = this.#queue.then(() => this.#run(setup, exprs));
    this.#queue = run.catch(() => {});
    return run;
  }

  async #run(setup: string, exprs: string[]): Promise<Evaluation[]> {
    const key = (e: string) => createHash('sha1').update(VERSION).update('\0').update(setup).update('\0').update(e).digest('hex');
    const missing = [...new Set(exprs.filter((e) => !(key(e) in this.#cache)))];
    /** `keep`: an answer of GHC's, written to the cache. Failures to get one (no runtime, a timeout) are not. */
    const failed = new Map<string, Evaluation>();
    const remember = (e: string, result: Evaluation, keep = true) => {
      this.computed++;
      if (!keep) return void failed.set(e, result);
      this.#cache[key(e)] = result;
      this.#dirty = true;
    };
    for (const e of missing) {
      let ghc: Ghc;
      try {
        ghc = await this.#session(setup);
      } catch (err) {
        // GHC cannot start, or the definitions do not compile: nothing of this request can be computed.
        for (const m of missing.filter((m) => !(key(m) in this.#cache))) remember(m, { ok: false, error: (err as Error).message }, false);
        break;
      }
      try {
        const r = await ghc.call('exec', [e], PER_EXPRESSION_MS);
        if (r.error || !r.result) remember(e, { ok: false, error: r.error ?? 'no result' });
        else if (r.result.code !== 0 || /^<interactive>:|error:|\*\*\* Exception/.test(r.result.stderr)) remember(e, { ok: false, error: (r.result.stderr || r.result.stdout).trim() });
        else remember(e, { ok: true, value: r.result.stdout.trim() });
      } catch (err) {
        remember(e, { ok: false, error: (err as Error).message }, false);
        // Timed out: the next expression starts a fresh GHC.
        this.#ghc?.stop();
        this.#ghc = null;
      }
    }
    return exprs.map((e) => this.#cache[key(e)] ?? failed.get(e)!);
  }

  async #session(setup: string): Promise<Ghc> {
    if (!fs.existsSync(path.join(this.#site, 'rootfs.tar.zst'))) throw new Error(`the Haskell runtime is not built (${this.#site}); run \`npm run build:runtime\` in the base`);
    if (!this.#ghc) this.#ghc = new Ghc(this.#site);
    const ghc = this.#ghc;
    await ghc.ready;
    if (ghc.loaded !== setup) {
      const r = await ghc.call('load', [{ [`${MODULE}.hs`]: `module ${MODULE} where\n${setup}\n` }, '-v0', `${MODULE}.hs`], 60_000);
      if (!r.result?.ok) throw new Error(`the definitions do not compile:\n${r.result?.stderr ?? r.error ?? ''}`.trim());
      ghc.loaded = setup;
    }
    return ghc;
  }

  /** Writes new results to the cache and stops GHC. */
  async close(): Promise<void> {
    await this.#queue;
    this.#ghc?.stop();
    this.#ghc = null;
    if (this.#dirty) {
      fs.mkdirSync(path.dirname(this.#cacheFile), { recursive: true });
      fs.writeFileSync(this.#cacheFile, JSON.stringify(this.#cache));
      this.#dirty = false;
    }
  }
}
