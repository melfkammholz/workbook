// The GHC session, running in a dedicated Worker. Driven by runtime.mjs; not meant to be used directly.
//
// Messages in:  { id, op: "load", args: [files, ghcArgs, target] }
//               { id, op: "exec", args: [input] }
//               { id, op: "write", args: [files] }        replace the files only; follow with exec(":r")
//               { type: "stdin", text }                   a line for the running statement ("" = end of input)
// Messages out: { type: "ready", timing }
//               { type: "out", stream: "stdout" | "stderr", text }       one line, as it is printed
//               { type: "stdin" }                                        the statement waits for a line
//               { type: "result", id, result } | { type: "result", id, error }
//               { type: "fatal", error }                                 boot failed
import { ConsoleStdout, Directory, File, OpenFile, PreopenDirectory, WASI } from "./browser_wasi_shim.mjs";
import { DyLDBrowserHost, main } from "./dyld.mjs";
import { loadRootfs, fetchSo } from "./rootfs.mjs";

// Experimental: worker.mjs?split loads .so files one by one (see split-site.sh).
const SPLIT = new URL(self.location.href).searchParams.has("split");
class SplitHost extends DyLDBrowserHost {
  async fetchWasm(p) { return fetchSo(p); }
}

const HS_SEARCHDIR = "@HS_SEARCHDIR@";
const WORK = "work";

const post = (m) => self.postMessage(m);
let out = [], err = [];
const sink = (stream, buf) => (text) => { buf().push(text); post({ type: "out", stream, text }); };

// stdout and stderr by lines, like the shim's ConsoleStdout.lineBuffered, but flush() hands over an unfinished
// line too: before the program waits for input, and when a call ends.
function lines(emit) {
  const dec = new TextDecoder("utf-8", { fatal: false });
  let buf = "";
  const fd = new ConsoleStdout((bytes) => {
    buf += dec.decode(bytes, { stream: true });
    const parts = buf.split("\n");
    buf = parts.pop();
    for (const l of parts) emit(l);
  });
  fd.flush = () => { if (buf) { const l = buf; buf = ""; emit(l); } };
  return fd;
}
const stdoutFd = lines(sink("stdout", () => out));
const stderrFd = lines(sink("stderr", () => err));
const flushOut = () => { stdoutFd.flush(); stderrFd.flush(); };

// Lines typed for the running statement, and the read waiting for one.
let typed = [];
let waiting = null;
globalThis.wbReadStdin = () => {
  flushOut();
  if (typed.length) return Promise.resolve(typed.shift());
  post({ type: "stdin" });
  return new Promise((resolve) => { waiting = resolve; });
};

async function boot() {
  const t0 = performance.now();
  const timing = {};
  const { rootfs, timing: fsTiming } = await loadRootfs({ PreopenDirectory, Directory, File, OpenFile, ConsoleStdout, WASI }, t0, { split: SPLIT });
  Object.assign(timing, fsTiming);
  const rpc = new (SPLIT ? SplitHost : DyLDBrowserHost)({ rootfs, stdout: sink("stdout", () => out), stderr: sink("stderr", () => err) });
  rpc.stdoutFd = stdoutFd;
  rpc.stderrFd = stderrFd;
  const dyld = await main({
    rpc,
    searchDirs: ["/tmp/clib", HS_SEARCHDIR],
    mainSoPath: "/tmp/libworkbench.so",
    args: ["libworkbench.so", "+RTS", "-c", "-RTS"],
    isIserv: false,
  });
  timing.dyld = performance.now() - t0;
  await dyld.exportFuncs.wbInit("/tmp/hslib/lib");
  timing.ready = performance.now() - t0;
  return { dyld, rootfs, timing };
}

// Replace /tmp/work with the given files (path -> text).
function writeTree(rootfs, files) {
  const tmp = rootfs.dir.contents.get("tmp");
  tmp.contents.delete(WORK);
  const top = new Directory(new Map());
  tmp.contents.set(WORK, top);
  const enc = new TextEncoder();
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split("/");
    let d = top;
    for (const p of parts.slice(0, -1)) {
      if (!d.contents.has(p)) d.contents.set(p, new Directory(new Map()));
      d = d.contents.get(p);
    }
    d.contents.set(parts.at(-1), new File(enc.encode(text)));
  }
}

const session = boot().then(
  (s) => { post({ type: "ready", timing: s.timing }); return s; },
  (e) => { post({ type: "fatal", error: String(e?.stack ?? e) }); throw e; },
);

const ops = {
  async load({ dyld, rootfs }, files, args, target) {
    writeTree(rootfs, files);
    const ok = await dyld.exportFuncs.wbLoad(`/tmp/${WORK}`, args, target);
    return { ok: ok === 1 };
  },
  async write({ rootfs }, files) {
    writeTree(rootfs, files);
    return { ok: true };
  },
  async exec({ dyld }, input) {
    return { code: await dyld.exportFuncs.wbExec(input) };
  },
};

self.onmessage = async ({ data: { id, op, args, type, text } }) => {
  if (type === "stdin") {
    if (waiting) { const w = waiting; waiting = null; w(text); } else typed.push(text);
    return;
  }
  try {
    const s = await session;
    out = []; err = [];
    typed = []; waiting = null;
    const t = performance.now();
    const result = await ops[op](s, ...args);
    flushOut();
    Object.assign(result, { ms: performance.now() - t, stdout: out.join("\n"), stderr: err.join("\n") });
    post({ type: "result", id, result });
  } catch (e) {
    post({ type: "result", id, error: String(e?.stack ?? e) });
  }
};
