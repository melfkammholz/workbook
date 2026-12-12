// Main-thread interface to the Haskell runtime (GHC in a Worker).
//
//   const hs = new HaskellRuntime({ timeoutMs: 10000 });
//   await hs.ready();
//   await hs.load({ "Leap.hs": src }, "-v0", "Leap.hs");      // { ok, ms, stdout, stderr }
//   await hs.exec("isLeap 2000");                              // { code, ms, stdout, stderr }
//   await hs.exec(":t isLeap");
//   await hs.writeFiles({ "Leap.hs": edited }); await hs.exec(":r");   // incremental reload
//   await hs.runTests(files, "-v0", "CheckMain.hs");           // { ok, results: [{name, status, ...}], ... }
//
// Calls run one at a time, in order. A call that runs past its timeout (a non-terminating
// computation the RTS cannot interrupt, e.g. a non-allocating loop) terminates the Worker:
// the call resolves with { timedOut: true, stdout, stderr } (the output seen so far), a fresh
// Worker starts, and the last successful load is replayed, so the session comes back with the
// same modules in scope. Later calls wait for that.
//
// load and exec take { signal } (an AbortSignal): aborting it ends the call as a timeout would,
// right away, with { interrupted: true, stdout, stderr }; a call still waiting is not sent. With
// { onOutput } they hand over each line the call prints as it comes: onOutput(stream, text).
//
// A statement can read stdin: when it waits for a line, onInput() is called (an exec option) and its timeout stops
// until input(text) sends one ("text" without the newline; null ends the input, like Ctrl+D). Lines sent before
// the statement asks are kept for it.
//
// With { spare: true } a second Worker is kept booted in the background, so a restart costs a
// reload instead of a full boot, at the price of a second session's memory (~300 MB).

const parseResults = (stdout) =>
  stdout.split("\n").filter((l) => l.startsWith("@@WB@@")).map((l) => JSON.parse(l.slice(6)));

export class HaskellRuntime {
  #opts;
  #cur = null;      // { worker, ready: Promise<timing> }
  #spare = null;
  #queue = Promise.resolve();
  #nextId = 1;
  #pending = new Map();   // id -> { resolve, out: [], err: [] }
  #lastLoad = null;       // [files, args, target]
  #restoring = null;      // the restart in progress, if any
  restarts = [];          // { reason, ms, replayMs }

  constructor({ workerUrl = new URL("./worker.mjs", import.meta.url), timeoutMs = 10000, spare = false, onStatus = () => {}, onOutput = () => {} } = {}) {
    this.#opts = { workerUrl, timeoutMs, spare, onStatus, onOutput };
    this.#cur = this.#spawn();
    if (spare) this.#spare = this.#spawn();
  }

  ready() { return this.#cur.ready; }

  #spawn() {
    const worker = new Worker(this.#opts.workerUrl, { type: "module" });
    const w = { worker };
    w.ready = new Promise((resolve, reject) => {
      worker.onmessage = ({ data: m }) => {
        if (m.type === "ready") resolve(m.timing);
        else if (m.type === "fatal") reject(new Error(m.error));
        else if (m.type === "out") {
          // Only the current worker's output belongs to a call.
          if (w !== this.#cur) return;
          for (const p of this.#pending.values()) {
            (m.stream === "stdout" ? p.out : p.err).push(m.text);
            p.onOutput?.(m.stream, m.text);
          }
          this.#opts.onOutput(m.stream, m.text);
        } else if (m.type === "stdin") {
          if (w !== this.#cur) return;
          for (const p of this.#pending.values()) p.waitInput?.();
        } else if (m.type === "result") {
          const p = this.#pending.get(m.id);
          if (!p) return;
          this.#pending.delete(m.id);
          m.error ? p.resolve({ error: m.error, stdout: p.out.join("\n"), stderr: p.err.join("\n") }) : p.resolve(m.result);
        }
      };
      worker.onerror = (e) => reject(new Error(e.message ?? "worker error"));
    });
    w.ready.catch(() => {});
    return w;
  }

  // Post one message to the current worker; resolves with its result, or { timedOut } / { crashed }.
  #post(op, args, timeoutMs, { signal, onOutput, onInput } = {}) {
    const w = this.#cur;
    const id = this.#nextId++;
    return new Promise((resolve) => {
      let timer;
      const done = (r) => {
        clearTimeout(timer);
        w.worker.removeEventListener("error", onError);
        signal?.removeEventListener("abort", onAbort);
        resolve(r);
      };
      const p = { resolve: done, out: [], err: [], onOutput };
      // Waiting for input is not computing: the clock stops, and starts afresh with the line.
      p.waitInput = () => { clearTimeout(timer); onInput?.(); };
      p.gotInput = () => { clearTimeout(timer); timer = setTimeout(() => fail("timedOut"), timeoutMs); };
      const fail = (flag) => { this.#pending.delete(id); done({ [flag]: true, stdout: p.out.join("\n"), stderr: p.err.join("\n") }); };
      const onError = () => fail("crashed");
      const onAbort = () => fail("interrupted");
      signal?.addEventListener("abort", onAbort);
      w.worker.addEventListener("error", onError);
      timer = setTimeout(() => fail("timedOut"), timeoutMs);
      this.#pending.set(id, p);
      w.worker.postMessage({ id, op, args });
    });
  }

  async #restart(reason) {
    const t0 = performance.now();
    this.#opts.onStatus({ state: "restarting", reason });
    this.#cur.worker.terminate();
    if (this.#spare) {
      this.#cur = this.#spare;
      this.#spare = this.#spawn();
    } else {
      this.#cur = this.#spawn();
    }
    await this.#cur.ready;
    const bootMs = performance.now() - t0;
    if (this.#lastLoad) await this.#post("load", this.#lastLoad, 120000);
    const r = { reason, ms: performance.now() - t0, bootMs };
    this.restarts.push(r);
    this.#opts.onStatus({ state: "ready", ...r });
  }

  // Run one call after the previous ones (and any restart they caused) have finished.
  #enqueue(op, args, timeoutMs = this.#opts.timeoutMs, { signal, onOutput, onInput } = {}) {
    const job = this.#queue.then(async () => {
      // Waiting for a restart ends as soon as the call is aborted.
      const abort = signal && new Promise((resolve) => signal.aborted ? resolve() : signal.addEventListener("abort", resolve, { once: true }));
      await Promise.race([(async () => { await this.#restoring; await this.#cur.ready; })(), abort].filter(Boolean));
      if (signal?.aborted) return { interrupted: true, stdout: "", stderr: "" };
      const r = await this.#post(op, args, timeoutMs, { signal, onOutput, onInput });
      // Resolve the caller now; the restart holds up the next call.
      const reason = r.timedOut ? "timeout" : r.crashed ? "crash" : r.interrupted ? "interrupt" : null;
      if (reason) this.#restoring = this.#restart(reason).catch(() => {});
      return r;
    });
    this.#queue = job.then(() => {}, () => {});
    return job;
  }

  async load(files, args, target, { timeoutMs, signal, onOutput } = {}) {
    const r = await this.#enqueue("load", [files, args, target], timeoutMs, { signal, onOutput });
    if (r.ok) this.#lastLoad = [files, args, target];
    return r;
  }

  // Replace the source files without loading; exec(":r") then recompiles what changed.
  async writeFiles(files) {
    const r = await this.#enqueue("write", [files]);
    if (r.ok && this.#lastLoad) this.#lastLoad = [files, ...this.#lastLoad.slice(1)];
    return r;
  }

  exec(input, { timeoutMs, signal, onOutput, onInput } = {}) {
    return this.#enqueue("exec", [input], timeoutMs, { signal, onOutput, onInput });
  }

  // A line for the running statement's stdin; null ends its input.
  input(text) {
    for (const p of this.#pending.values()) p.gotInput?.();
    this.#cur.worker.postMessage({ type: "stdin", text: text === null ? "" : text + "\n" });
  }

  // Load a test driver (e.g. CheckMain.hs importing Workbook.Check and the student's modules)
  // and run its main. The loaded modules stay in scope for the REPL afterwards.
  async runTests(files, args, target, { timeoutMs } = {}) {
    const load = await this.load(files, args, target, { timeoutMs });
    if (!load.ok) return { ok: false, load, results: [], stdout: load.stdout, stderr: load.stderr };
    const run = await this.exec("main", { timeoutMs });
    return { ok: run.code === 0, load, run, results: parseResults(run.stdout ?? ""), timedOut: run.timedOut,
      stdout: run.stdout, stderr: run.stderr };
  }

  terminate() {
    this.#cur?.worker.terminate();
    this.#spare?.worker.terminate();
  }
}
