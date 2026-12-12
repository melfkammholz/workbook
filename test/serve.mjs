// Minimal static server for tests. Usage: node serve.mjs <dir> [port]
// Cache-Control: no-cache, with ETags, so the browser revalidates (304) and can use its caches.
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';

export function serve(dir, port = 0) {
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.hs': 'text/plain' };
  const log = [];
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const f = join(dir, path === '/' ? 'index.html' : path);
    let st;
    try { st = statSync(f); } catch { res.writeHead(404).end(); log.push([req.url, 404]); return; }
    const etag = `"${st.size}-${st.mtimeMs}"`;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }).end(); log.push([req.url, 304]); return; }
    res.writeHead(200, { 'Content-Type': types[extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag,
      'Content-Length': st.size });
    res.end(readFileSync(f));
    log.push([req.url, 200]);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () =>
    resolve({ url: `http://127.0.0.1:${server.address().port}`, log, close: () => server.close() })));
}

if (import.meta.main) {
  const s = await serve(process.argv[2], Number(process.argv[3] ?? 8080));
  console.log(s.url);
}
