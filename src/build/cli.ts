#!/usr/bin/env node
// workbook build [--chapters a,b] [--out dist] [course-dir]   the static site
// workbook dev   [--chapters a,b] [--port 5173] [course-dir]  the app with live content, rebuilt on every change

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import react from '@vitejs/plugin-react';
import { build as viteBuild, createServer, type InlineConfig, type Plugin } from 'vite';
import { buildContent, type BuildResult, type Message } from './content.ts';
import { Evaluator } from './evaluate.ts';
import { EQCHECK_WASM } from './eqcheck.ts';
import { SLDCHECK_WASM } from './sldcheck.ts';

const BASE = path.resolve(import.meta.dirname, '../..');
const APP = path.join(BASE, 'app');
/** The GHC image, built by runtime/haskell/build.sh (`npm run build:runtime`). */
const HASKELL_RUNTIME = process.env['WORKBOOK_HASKELL_RUNTIME'] ?? path.join(BASE, '.runtime/haskell-build/site');
/** SWI-Prolog: the npm package's web build, and the worker and drivers of runtime/prolog. */
const SWIPL = path.join(BASE, 'node_modules/swipl-wasm/dist/swipl');
const SWIPL_FILES = ['swipl-web.js', 'swipl-web.wasm', 'swipl-web.data'];
const PROLOG_FILES = ['worker.js', 'workbook_check.pl', 'workbook_load.pl', 'workbook_repl.pl'];
/** The checkers for SLD trees and equational proofs: the WebAssembly module, the worker, and the WASI shim the Haskell runtime has too. */
const checkerFiles = (wasm: string): Record<string, string> => ({
  [path.basename(wasm)]: wasm,
  'worker.mjs': path.join(BASE, 'runtime/wasi/worker.mjs'),
  'browser_wasi_shim.mjs': path.join(BASE, 'runtime/haskell/vendor/browser_wasi_shim.mjs'),
});
const CHECKERS: Record<'sld' | 'eq', Record<string, string>> = { sld: checkerFiles(SLDCHECK_WASM), eq: checkerFiles(EQCHECK_WASM) };
/** Results the build computed for widgets, kept between builds. */
const EVALUATIONS = path.join(BASE, '.runtime/evaluations.json');
/** Where a file of the Prolog runtime comes from. */
const prologSource = (f: string) => (SWIPL_FILES.includes(f) ? path.join(SWIPL, f) : PROLOG_FILES.includes(f) ? path.join(BASE, 'runtime/prolog', f) : null);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    chapters: { type: 'string' },
    out: { type: 'string' },
    port: { type: 'string' },
    verbose: { type: 'boolean', short: 'v' },
  },
});
const [command, dir = '.'] = positionals;
const root = path.resolve(dir);
const chapters = values.chapters?.split(',').map((s) => s.trim()).filter(Boolean);

function report(messages: Message[]): boolean {
  for (const m of messages) {
    const at = [m.file, m.line, m.column].filter((x) => x !== undefined && x !== '').join(':');
    console.error(`${at ? at + ': ' : ''}${m.severity}: ${m.message}`);
  }
  const errors = messages.filter((m) => m.severity === 'error').length;
  const warnings = messages.length - errors;
  if (errors || warnings) console.error(`${errors} error(s), ${warnings} warning(s)`);
  return errors === 0;
}

/** The files under data/ for one build. */
function dataFiles(r: BuildResult): Map<string, string> {
  const files = new Map<string, string>();
  files.set('course.json', JSON.stringify(r.course));
  for (const ch of r.chapters) files.set(`chapters/${ch.id}.json`, JSON.stringify(ch));
  files.set('typst.css', r.typstCss);
  return files;
}

const appConfig = (extra: InlineConfig): InlineConfig => ({
  configFile: false,
  root: APP,
  base: './',
  plugins: [react()],
  logLevel: 'warn',
  ...extra,
});

async function build() {
  const t0 = performance.now();
  const evaluator = new Evaluator(HASKELL_RUNTIME, EVALUATIONS);
  const r = await buildContent(root, { ...(chapters ? { chapters } : {}), evaluator });
  await evaluator.close();
  const ok = report(r.messages);
  if (!ok) process.exit(1);
  const out = path.resolve(values.out ?? path.join(root, 'dist'));
  await viteBuild(appConfig({ build: { outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 1000 } }));
  for (const [f, text] of dataFiles(r)) {
    fs.mkdirSync(path.dirname(path.join(out, 'data', f)), { recursive: true });
    fs.writeFileSync(path.join(out, 'data', f), text);
  }
  if (r.course.runtimes.includes('haskell')) copyHaskellRuntime(path.join(out, 'runtime/haskell'));
  if (r.course.runtimes.includes('prolog')) copyPrologRuntime(path.join(out, 'runtime/prolog'));
  for (const name of ['sld', 'eq'] as const) if (r.course.runtimes.includes(name)) copyChecker(name, path.join(out, 'runtime', name));
  writeOffline(out, r.course.title);
  const n = r.chapters.reduce((s, c) => s + c.items.filter((i) => i.kind !== 'section').length, 0);
  console.log(`built ${r.chapters.length} chapter(s), ${n} items, into ${path.relative(process.cwd(), out) || '.'} in ${((performance.now() - t0) / 1000).toFixed(1)} s (version ${r.course.version})`);
}

function copyHaskellRuntime(to: string) {
  if (!fs.existsSync(path.join(HASKELL_RUNTIME, 'rootfs.tar.zst'))) {
    console.error(`error: the Haskell runtime is not built (${HASKELL_RUNTIME}); run \`npm run build:runtime\` in the base`);
    process.exit(1);
  }
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(HASKELL_RUNTIME)) fs.copyFileSync(path.join(HASKELL_RUNTIME, f), path.join(to, f));
  // The main-thread side is plain JavaScript: take it from the source, so a change needs no rebuild of the runtime.
  fs.copyFileSync(path.join(BASE, 'runtime/haskell/runtime.mjs'), path.join(to, 'runtime.mjs'));
  fs.cpSync(path.join(BASE, 'assets/haskell'), path.join(to, 'lib'), { recursive: true });
}

function copyPrologRuntime(to: string) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of [...SWIPL_FILES, ...PROLOG_FILES]) fs.copyFileSync(prologSource(f)!, path.join(to, f));
}

function copyChecker(name: 'sld' | 'eq', to: string) {
  fs.mkdirSync(to, { recursive: true });
  for (const [f, from] of Object.entries(CHECKERS[name])) fs.copyFileSync(from, path.join(to, f));
}

/** All files under dir, as paths relative to it with forward slashes. */
function filesUnder(dir: string): string[] {
  return (fs.readdirSync(dir, { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((d) => d.isFile())
    .map((d) => path.relative(dir, path.join(d.parentPath, d.name)).split(path.sep).join('/'))
    .sort();
}

function hashFiles(dir: string, files: string[]): string {
  const h = createHash('sha256');
  for (const f of files) h.update(f + '\0').update(fs.readFileSync(path.join(dir, f))).update('\0');
  return h.digest('hex').slice(0, 16);
}

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#2a59a8"/><circle cx="32" cy="32" r="17" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="6"/><path d="M32 15a17 17 0 0 1 17 17" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/></svg>`;

/** The service worker, the web app manifest and its icon: the site works offline and can be installed as an app. */
function writeOffline(out: string, title: string) {
  fs.writeFileSync(path.join(out, 'icon.svg'), ICON);
  const manifest = {
    name: title,
    short_name: title,
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: '#ebe7e1',
    theme_color: '#ebe7e1',
    icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
  fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2));
  const index = path.join(out, 'index.html');
  fs.writeFileSync(
    index,
    fs
      .readFileSync(index, 'utf8')
      .replace('</head>', '<link rel="manifest" href="./manifest.webmanifest" />\n<link rel="icon" href="./icon.svg" type="image/svg+xml" />\n<meta name="theme-color" content="#ebe7e1" media="(prefers-color-scheme: light)" />\n<meta name="theme-color" content="#171513" media="(prefers-color-scheme: dark)" />\n</head>'),
  );
  const all = filesUnder(out).filter((f) => f !== 'sw.js');
  const app = all.filter((f) => !f.startsWith('runtime/'));
  // Each runtime is cached on its own, so a content update does not fetch it again. Prolog and the checkers are small
  // (~2 MB and ~1 MB each, compressed) and cached with the app; Haskell (~50 MB) only once it has started.
  const runtimes: Record<string, { hash: string; files: string[]; eager: boolean }> = {};
  for (const name of ['haskell', 'prolog', 'sld', 'eq']) {
    const files = all.filter((f) => f.startsWith(`runtime/${name}/`));
    if (files.length) runtimes[name] = { hash: hashFiles(out, files), files, eager: name !== 'haskell' };
  }
  const BUILD = { app: { hash: hashFiles(out, app), files: app }, runtimes };
  fs.writeFileSync(path.join(out, 'sw.js'), `const BUILD = ${JSON.stringify(BUILD)};\n\n${fs.readFileSync(path.join(APP, 'sw.js'), 'utf8')}`);
}

async function dev() {
  let current: BuildResult | null = null;
  const evaluator = new Evaluator(HASKELL_RUNTIME, EVALUATIONS);
  let files = new Map<string, string>();
  const rebuild = async () => {
    const t0 = performance.now();
    current = await buildContent(root, { ...(chapters ? { chapters } : {}), evaluator });
    await evaluator.close();
    report(current.messages);
    files = dataFiles(current);
    console.log(`content built in ${Math.round(performance.now() - t0)} ms (version ${current.course.version})`);
  };
  await rebuild();

  const serveContent: Plugin = {
    name: 'workbook-content',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? '').split('?')[0]!);
        const data = /^\/data\/(.+)$/.exec(url);
        if (data) {
          const text = files.get(data[1]!);
          if (text === undefined) return next();
          res.setHeader('content-type', data[1]!.endsWith('.css') ? 'text/css' : 'application/json');
          res.setHeader('cache-control', 'no-store');
          return res.end(text);
        }
        const pl = /^\/runtime\/prolog\/([^/]+)$/.exec(url);
        const plFile = pl && prologSource(pl[1]!);
        if (plFile) {
          const type = { '.js': 'text/javascript', '.wasm': 'application/wasm' }[path.extname(plFile)] ?? 'application/octet-stream';
          res.setHeader('content-type', type);
          res.setHeader('cache-control', 'no-cache');
          return fs.createReadStream(plFile).pipe(res);
        }
        const checker = /^\/runtime\/(sld|eq)\/([^/]+)$/.exec(url);
        const checkerFile = checker && CHECKERS[checker[1] as 'sld' | 'eq'][checker[2]!];
        if (checkerFile) {
          res.setHeader('content-type', checkerFile.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
          res.setHeader('cache-control', 'no-cache');
          return fs.createReadStream(checkerFile).pipe(res);
        }
        const rt = /^\/runtime\/haskell\/(.+)$/.exec(url);
        if (rt) {
          const rel = rt[1]!;
          // runtime.mjs from the source, as the build does; the rest from the built runtime.
          const p = rel.startsWith('lib/')
            ? path.join(BASE, 'assets/haskell', rel.slice(4))
            : rel === 'runtime.mjs'
              ? path.join(BASE, 'runtime/haskell/runtime.mjs')
              : path.join(HASKELL_RUNTIME, rel);
          if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return next();
          const type = { '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.hs': 'text/plain' }[path.extname(p)] ?? 'application/octet-stream';
          res.setHeader('content-type', type);
          if (type === 'text/javascript') res.setHeader('cache-control', 'no-cache');
          return fs.createReadStream(p).pipe(res);
        }
        next();
      });
      // Content changes: rebuild, then reload the page.
      let timer: NodeJS.Timeout | undefined;
      fs.watch(root, { recursive: true }, (_e, f) => {
        if (!f || f.startsWith('dist') || f.startsWith('node_modules') || f.startsWith('.')) return;
        clearTimeout(timer);
        timer = setTimeout(async () => {
          await rebuild();
          server.ws.send({ type: 'full-reload' });
        }, 100);
      });
    },
  };
  const server = await createServer(appConfig({ plugins: [react(), serveContent], server: { port: Number(values.port ?? 5173) }, logLevel: 'info' }));
  await server.listen();
  server.printUrls();
}

if (command === 'build') await build();
else if (command === 'dev') await dev();
else {
  console.error('usage: workbook build|dev [--chapters a,b] [--out dist] [--port 5173] [course-dir]');
  process.exit(2);
}
