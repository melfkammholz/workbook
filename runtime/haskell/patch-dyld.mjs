// Patches GHC's dyld.mjs (from the wasm32-wasi-ghc libdir) for the workbook. Fails loudly if
// the upstream code no longer matches. Usage: node patch-dyld.mjs <dyld.mjs>
import { readFileSync, writeFileSync } from 'node:fs';
const file = process.argv[2];
let s = readFileSync(file, 'utf8');
const patches = [
  // 1. Use the vendored WASI shim instead of esm.sh, so nothing is fetched from another origin.
  ['await import("https://esm.sh/gh/haskell-wasm/browser_wasi_shim")', 'await import("./browser_wasi_shim.mjs")'],
  // 2. Every module's env used to get a copy of all exports loaded so far ({...this.exportFuncs}):
  //    O(symbols) per module, about 0.6 s of the boot. Look them up lazily instead.
  [`        env: {
          memory: this.#memory,
          __indirect_function_table: this.#table,
          __stack_pointer: this.#sp,
          ...this.exportFuncs,
        },`, `        env: new Proxy(
          {
            memory: this.#memory,
            __indirect_function_table: this.#table,
            __stack_pointer: this.#sp,
          },
          {
            get: (t, k) => (k in t ? t[k] : this.exportFuncs[k]),
            has: (t, k) => k in t || k in this.exportFuncs,
          }
        ),`],
  // 3. Let the host bring its own stdout and stderr, which can hand over a line not finished yet (a prompt
  //    printed with putStr before the program reads stdin).
  ['wasi.ConsoleStdout.lineBuffered((msg) => this.#rpc.stdout(msg)),', 'this.#rpc.stdoutFd ?? wasi.ConsoleStdout.lineBuffered((msg) => this.#rpc.stdout(msg)),'],
  ['wasi.ConsoleStdout.lineBuffered((msg) => this.#rpc.stderr(msg)),', 'this.#rpc.stderrFd ?? wasi.ConsoleStdout.lineBuffered((msg) => this.#rpc.stderr(msg)),'],
];
for (const [from, to] of patches) {
  const n = s.split(from).length - 1;
  if (n !== 1) { console.error(`patch-dyld: expected 1 match, found ${n}:\n${from}`); process.exit(1); }
  s = s.replace(from, to);
}
writeFileSync(file, s);
