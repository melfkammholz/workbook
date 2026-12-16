// A command-line checker compiled to WebAssembly (sldcheck for SLD trees, eqcheck for equational proofs), run in a
// Worker. First taken from sldcheck's own web page (web/src/checker/worker.ts and run.ts).
//
// The module is a WASI command: every request is a fresh instance with the given texts as files in /work, run with the
// command line the CLI takes. The module is fetched and compiled once.
//
// In:  `{ id, url }` first (where the .wasm is), then `{ id, args, files }`: the command line, and file names to texts.
// Out: `{ id, result: { code, stdout, stderr } }` or `{ id, error }`.
import { ConsoleStdout, File, OpenFile, PreopenDirectory, WASI } from './browser_wasi_shim.mjs';

let module = null;

function decode(chunks) {
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return new TextDecoder().decode(all);
}

async function run(m, args, files) {
  const enc = new TextEncoder();
  const stdout = [];
  const stderr = [];
  const contents = new Map(Object.entries(files).map(([name, text]) => [name, new File(enc.encode(text), { readonly: true })]));
  const fds = [
    new OpenFile(new File(new Uint8Array(), { readonly: true })),
    new ConsoleStdout((b) => stdout.push(b.slice())),
    new ConsoleStdout((b) => stderr.push(b.slice())),
    new PreopenDirectory('/work', contents),
  ];
  const wasi = new WASI(args, [], fds);
  const instance = await WebAssembly.instantiate(m, { wasi_snapshot_preview1: wasi.wasiImport });
  const code = wasi.start(instance);
  return { code, stdout: decode(stdout), stderr: decode(stderr) };
}

self.onmessage = async ({ data: msg }) => {
  try {
    if (msg.url) {
      module = WebAssembly.compileStreaming(fetch(msg.url)).catch(async () => WebAssembly.compile(await (await fetch(msg.url)).arrayBuffer()));
      await module;
      self.postMessage({ id: msg.id, result: { code: 0, stdout: '', stderr: '' } });
      return;
    }
    if (!module) throw new Error('The checker was not loaded.');
    const m = await module;
    const result = await run(m, msg.args, msg.files);
    self.postMessage({ id: msg.id, result });
  } catch (err) {
    self.postMessage({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
  }
};
