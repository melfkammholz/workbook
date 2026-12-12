// Runs the browser's GHC worker (runtime/haskell/worker.mjs, as built into the image) in a Node worker thread, for the
// build's evaluations (evaluate.ts). It speaks the same messages as in the browser.

import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

const site: string = workerData.site;
const port = parentPort!;

// The worker fetches its image next to itself: serve file: URLs from disk.
const netFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.protocol !== 'file:') return netFetch(input, init);
  const bytes = await readFile(fileURLToPath(url));
  return new Response(bytes, { headers: { 'content-type': url.pathname.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } });
}) as typeof fetch;

const g = globalThis as unknown as { self: unknown; postMessage: (m: unknown) => void; onmessage?: (e: { data: unknown }) => void; location: { href: string } };
g.self = globalThis;
g.location = { href: pathToFileURL(`${site}/worker.mjs`).href };
g.postMessage = (m) => port.postMessage(m);
port.on('message', (data) => g.onmessage?.({ data }));

// dyld.mjs takes Node's own WASI when it sees Node, but the worker wants the browser path with its in-memory image.
const node = globalThis.process;
Object.defineProperty(globalThis, 'process', { value: { versions: {}, env: {} }, configurable: true, writable: true });
try {
  await import(pathToFileURL(`${site}/dyld.mjs`).href);
} finally {
  Object.defineProperty(globalThis, 'process', { value: node, configurable: true, writable: true });
}
await import(pathToFileURL(`${site}/worker.mjs`).href);
