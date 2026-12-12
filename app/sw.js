// The service worker that makes a built workbook work offline. The build prepends `const BUILD = {...}`: the files
// of the site, each list with a hash of its contents.
//
// - The app (page, scripts, styles, fonts, content) is cached when the worker installs, as one versioned cache. A new
//   build is a new worker; it waits until the student reloads (the page shows a notice), so a page never mixes builds.
// - Each runtime has its own cache, named by its hash, that survives content updates. An eager one (Prolog, ~2 MB
//   compressed) is cached on install with the app; the others (Haskell, ~50 MB) on first use only.
/* global BUILD */

const SCOPE = new URL(self.registration.scope);
const PREFIX = `wb:${SCOPE.pathname}:`;
const APP = `${PREFIX}app:${BUILD.app.hash}`;
const RUNTIMES = Object.fromEntries(Object.entries(BUILD.runtimes).map(([name, r]) => [name, { ...r, cache: `${PREFIX}runtime-${name}:${r.hash}` }]));
const appFiles = new Set(BUILD.app.files);
/** Path -> the runtime it belongs to. */
const runtimeOf = new Map(Object.values(RUNTIMES).flatMap((r) => r.files.map((f) => [f, r])));
const at = (f) => new URL(f, SCOPE).href;

self.addEventListener('install', (e) => {
  // Bypass the HTTP cache, so the cache holds exactly this build.
  e.waitUntil(
    Promise.all([
      caches.open(APP).then((c) => c.addAll(BUILD.app.files.map((f) => new Request(at(f), { cache: 'reload' })))),
      ...Object.values(RUNTIMES)
        .filter((r) => r.eager)
        .map(cacheRuntime),
    ]),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const keep = new Set([APP, ...Object.values(RUNTIMES).map((r) => r.cache)]);
      for (const k of await caches.keys()) if (k.startsWith(PREFIX) && !keep.has(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

/** Puts every file of the runtime into its cache that is not there yet. */
async function cacheRuntime(rt) {
  const c = await caches.open(rt.cache);
  for (const f of rt.files) {
    if (await c.match(at(f))) continue;
    const r = await fetch(at(f), { cache: 'no-cache' });
    if (r.ok) await c.put(at(f), r);
  }
}

async function runtimeCached(rt) {
  const c = await caches.open(rt.cache);
  for (const f of rt.files) if (!(await c.match(at(f)))) return false;
  return true;
}

async function status() {
  const runtimes = {};
  for (const [name, rt] of Object.entries(RUNTIMES)) runtimes[name] = await runtimeCached(rt);
  return { app: BUILD.app.hash, runtimes };
}

self.addEventListener('message', (e) => {
  const reply = (m) => e.ports[0]?.postMessage(m);
  if (e.data?.type === 'skip-waiting') self.skipWaiting();
  else if (e.data?.type === 'status') e.waitUntil(status().then(reply));
  else if (e.data?.type === 'cache-runtime') {
    const rt = RUNTIMES[e.data.runtime];
    if (!rt) reply({ ok: false, error: `no runtime "${e.data.runtime}"` });
    else e.waitUntil(cacheRuntime(rt).then(() => reply({ ok: true }), (err) => reply({ ok: false, error: String(err) })));
  }
});

async function fromCache(name, req, store) {
  const c = await caches.open(name);
  const hit = await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  // What is stored stays: check it against the server rather than take a possibly older copy from the HTTP cache.
  const r = await fetch(store ? new Request(req, { cache: 'no-cache' }) : req);
  if (store && r.ok && r.status === 200) await c.put(req.url.split('?')[0], r.clone());
  return r;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  const path = url.pathname.slice(SCOPE.pathname.length);
  // Routes are in the hash: every page is index.html.
  if (req.mode === 'navigate' && (path === '' || path === 'index.html')) e.respondWith(fromCache(APP, at('index.html'), false));
  else if (appFiles.has(path)) e.respondWith(fromCache(APP, req, false));
  else if (runtimeOf.has(path)) e.respondWith(fromCache(runtimeOf.get(path).cache, req, true));
});
