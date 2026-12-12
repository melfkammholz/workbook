// sldcheck (https://github.com/melfkammholz/sldcheck), compiled to WebAssembly, checks SLD trees written in its
// notation against a Prolog program. Taken from sldcheck's own web page (web/src/checker/worker.ts and run.ts).
//
// sldcheck.wasm is a WASI command: every request is a fresh instance with the two texts as files in /work, run with
// the command line the CLI takes. The module is fetched and compiled once.
//
// In:  `{ id, url }` first (where the .wasm is), then `{ id, mode, tree, program }`; mode `tree` reads the tree for
//      drawing it (`--tree`), `check` checks it against the program (`--json`).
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
    const flag = msg.mode === 'tree' ? '--tree' : '--json';
    const result = await run(m, ['sldcheck', flag, '/work/tree.sld', '/work/program.pl'], { 'tree.sld': msg.tree, 'program.pl': msg.program });
    self.postMessage({ id: msg.id, result });
  } catch (err) {
    self.postMessage({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
  }
};
