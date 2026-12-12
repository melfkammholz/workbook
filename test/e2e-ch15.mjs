// End-to-end check of chapter 15, the first Prolog chapter (built with 01–03), in headless Chromium: SWI-Prolog in
// a Worker for tests and REPL, the shared file groups (chords, peano), syntax errors, endless loops in tests and in
// the REPL, highlighting in the texts and the editor.
// Usage: node test/e2e-ch15.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = await import('playwright').catch(() => createRequire('/home/melf/Desktop/wb/workbook/package.json')('playwright'));

const [dist, shots = new URL('../.runtime/screenshots', import.meta.url).pathname] = process.argv.slice(2);
const srv = await serve(dist);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 950 } });
const foreign = [];
await context.route('**/*', (r) => (r.request().url().startsWith(srv.url) ? r.continue() : (foreign.push(r.request().url()), r.abort())));
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept());
let fails = 0;
const ok = (cond, label) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) fails++; };
const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
const editor = '.code-panel > .editor .cm-content';
const doc = () => page.evaluate((sel) => document.querySelector(sel).cmTile.view.state.doc.toString(), editor);
const setCode = async (s) => {
  await page.click(editor);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(s);
};
const head = async () => (await page.locator('.report-head').first().textContent()) ?? '';
const runTests = async (expect) => {
  await page.click('button:has-text("Tests ausführen")');
  await page.waitForFunction((e) => [...document.querySelectorAll('.report-head')].some((h) => h.textContent.match(e)), expect, { timeout: 90000 }).catch(() => {});
  return head();
};
const solutionOf = async () => {
  await page.click('button:has-text("Lösung zeigen")');
  const s = await page.evaluate(() => document.querySelector('.solution .cm-content').cmTile.view.state.doc.toString());
  await page.click('button:has-text("Lösung ausblenden")');
  return s;
};
const query = async (q) => {
  const before = await page.locator('.repl-log pre').count();
  await page.fill('.repl-input input', q);
  await page.press('.repl-input input', 'Enter');
  await page.waitForFunction((n) => document.querySelectorAll('.repl-log pre').length >= n + 2, before, { timeout: 30000 }).catch(() => {});
  return (await page.locator('.repl-log pre').allTextContents()).slice(before + 1).join('\n');
};
const allPass = (h) => { const m = h.match(/^(\d+) von (\d+)/); return !!m && m[1] === m[2]; };

await page.goto(`${srv.url}/index.html`);
await page.waitForSelector('.home-chapters');
ok((await page.locator('.home-chapters a[href$="15-prolog-basics"]').count()) === 1, 'home: chapter 15 linked');

await page.goto(`${srv.url}/index.html#/chapter/15-prolog-basics`);
await page.waitForSelector('.item-list.detailed');
const n = await page.locator('.item-list.detailed li a').count();
ok(n === 28, `chapter: ${n} items`);
const sections = await page.locator('.item-list.detailed .item-section').allTextContents();
ok(sections.join('|') === 'Grundlagen|Relationen und Listen|Graphen|Akkorde|Peano-Zahlen', `chapter: sections ${sections.join(', ')}`);

// reachable-prolog: one file with tests. Prolog starts by itself.
await page.goto(`${srv.url}/index.html#/item/reachable-prolog`);
await page.waitForSelector(editor);
ok((await page.locator('.pane-task pre code span[style]').count()) > 3, 'reachable: Prolog code in the text is highlighted');
ok((await page.locator(`${editor} span[class]`).count()) > 3, 'reachable: the editor highlights Prolog');
ok((await page.locator('.repl-input span').textContent()) === '?-', 'REPL prompt is ?-');
const t0 = Date.now();
await page.waitForSelector('.load-dot.ok', { timeout: 30000 }).catch(() => {});
console.log(`     Prolog ready and starter loaded: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const h1 = await runTests('von 6');
ok(/^0 von 6 Tests bestanden$/.test(h1), `reachable starter: ${h1}`);
ok((await page.locator('.report-note, .result-message').first().textContent())?.includes('reachable/4'), 'reachable starter: says reachable/4 is missing');
await setCode(await solutionOf());
const t1 = Date.now();
const h2 = await runTests('^6 von 6');
ok(h2 === '6 von 6 Tests bestanden', `reachable solution: ${h2} (${Date.now() - t1} ms)`);
await shot('ch15-reachable');
await page.click('.dock-tabs button:has-text("REPL")');
await page.waitForSelector('.load-dot.ok', { timeout: 30000 });
const a1 = await query('reachable(1, X, [(1, 2), (2, 3)]).');
ok(a1.includes('X = 1') && a1.includes('X = 3') && a1.trim().endsWith('false.'), `REPL: all solutions (${a1.replace(/\n/g, ' ')})`);
const a2 = await query('foo(1).');
ok(/Unknown procedure: foo\/1/.test(a2), `REPL: unknown procedure (${a2})`);
ok((await page.locator('.repl-log pre.repl-err').count()) >= 1, 'REPL: the error is shown as one');
await shot('ch15-reachable-repl');

// A syntax error: the tests do not run, the message names the line.
await setCode((await doc()) + '\nbroken(X :- .\n');
const h3 = await runTests('nicht laden');
ok(h3 === 'Dein Programm lässt sich nicht laden', `syntax error: ${h3}`);
const diag = (await page.locator('.test-report .ghc-output').first().textContent()) ?? '';
const brokenLine = (await doc()).split('\n').findIndex((l) => l.startsWith('broken')) + 1;
ok(new RegExp(`^Reachable\\.pl:${brokenLine}:\\d+: error: Syntax error`).test(diag), `syntax error: located once (${diag.split('\n')[0]})`);
await shot('ch15-syntax-error');

// An endless loop in a test: stopped by the step limit, the other tests still run.
await setCode('reachable(X, Y, G) :- reachable(X, Y, G).\n');
const t2 = Date.now();
const h4 = await runTests('von 6');
ok(/^0 von 6/.test(h4) && (await page.locator('.result-timeout').count()) >= 1, `endless test: ${h4}, ${await page.locator('.result-timeout').count()} timed out (${((Date.now() - t2) / 1000).toFixed(1)} s)`);

// An endless query in the REPL: the watchdog restarts Prolog, and the REPL works again.
await setCode(await solutionOf());
await page.click('.dock-tabs button:has-text("REPL")');
await page.waitForSelector('.load-dot.ok', { timeout: 30000 });
const t3 = Date.now();
await page.fill('.repl-input input', 'repeat, fail.');
await page.press('.repl-input input', 'Enter');
await page.waitForSelector('.repl-input .repl-stop', { timeout: 5000 });
await page.waitForTimeout(500);
await page.click('.repl-input .repl-stop');
await page.waitForSelector('.repl-input .repl-stop', { state: 'detached', timeout: 10000 });
ok((await page.locator('.repl-log pre').last().textContent()) === 'Abgebrochen.', `REPL: stopped an endless query (${Date.now() - t3} ms)`);
const a3 = await query('reachable(1, 2, [(1, 2)]).');
ok(/^true\b/.test(a3.trim()), `REPL after the restart: files loaded again (${a3})`);

// The chords group: two exercises in one file; the first reveals its own part of the solution, the second both.
await page.goto(`${srv.url}/index.html#/item/semitone-append`);
await page.waitForSelector(editor);
ok((await page.locator('.code-head .tabs button').allTextContents()).join('|') === 'Chords.pl', 'semitone-append: Chords.pl');
const h5 = await runTests('von 6');
ok(/^\d+ von 6/.test(h5), `semitone-append starter: ${h5}`);
const s1 = await solutionOf();
ok(s1.includes('append(_, [X, Y|_]') && s1.includes('% Implement all_major/2 here.'), 'semitone-append: the solution reveals only its own part, not the later one');
await setCode(s1);
ok(allPass(await runTests('^6 von 6')), 'semitone-append solution: 6 von 6');
await page.goto(`${srv.url}/index.html#/item/all-major`);
await page.waitForSelector(editor);
ok((await doc()).includes('append(_, [X, Y|_]'), 'all-major: the work from semitone-append carries over');
const h6 = await runTests('von 3');
ok(/^0 von 3/.test(h6), `all-major with the other part only: ${h6}`);
await page.click('button:has-text("Lösung zeigen")');
const note = await page.locator('.solution-note').textContent();
await page.click('button:has-text("Lösung ausblenden")');
ok(note.includes('früheren Aufgaben'), `all-major: the note says the earlier part is solved (${note})`);
const s2 = await solutionOf();
ok(s2.includes('append(_, [X, Y|_]') && s2.includes('all_major(R, Cs)'), 'all-major: the solution reveals its own part and the earlier one');
await setCode((await doc()).replace('% Implement all_major/2 here.', s2.slice(s2.indexOf('whole_tone'))));
ok(allPass(await runTests('^3 von 3')), 'all-major solution: 3 von 3');
await shot('ch15-all-major');
await page.click('button:has-text("Neu beginnen")');
await page.waitForFunction(() => document.querySelector('.code-panel > .editor .cm-content')?.textContent?.includes('semitone(c, cs)'));
await page.goto(`${srv.url}/index.html#/item/semitone-append`);
await page.waitForSelector(editor);
ok((await doc()).includes('semitone(c, cs). semitone(cs, d).'), 'start over resets the group for both exercises');

// The peano group.
await page.goto(`${srv.url}/index.html#/item/peano`);
await page.waitForSelector(editor);
const s3 = await solutionOf();
ok(!s3.includes('to_nat(o, 0)'), 'peano: parts of exercises in chapter 20 stay hidden');
await setCode(s3);
ok(allPass(await runTests('^12 von 12')), 'peano solution: 12 von 12');

// A scratch editor: write a predicate, query it.
await page.goto(`${srv.url}/index.html#/item/zip-prolog`);
await page.waitForSelector(editor);
await setCode('zip([], _, []).\nzip(_, [], []).\nzip([X|Xs], [Y|Ys], [(X, Y)|Zs]) :- zip(Xs, Ys, Zs).\n');
await page.click('.dock-tabs button:has-text("REPL")');
await page.waitForFunction(() => document.querySelector('.load-dot')?.className.includes('ok'), null, { timeout: 30000 });
const a4 = await query('zip([1, 2], [3, 4, 5], Z).');
ok(a4.startsWith('Z = [(1,3),(2,4)]'), `scratch: query (${a4.replace(/\n/g, ' ')})`);
await shot('ch15-scratch');
await page.reload();
await page.waitForSelector(editor);
const after = await doc();
ok(after.includes('zip([X|Xs]'), `scratch: work survives a reload${after.includes('zip([X|Xs]') ? '' : ` (${JSON.stringify(after)})`}`);

// Offline: Prolog is cached with the app when the service worker installs, without being asked.
await page.evaluate(() => navigator.serviceWorker.ready);
await page.waitForFunction(() => caches.keys().then((k) => k.some((x) => x.includes(':runtime-prolog:'))), null, { timeout: 30000 });
const cached = await page.evaluate(async () => {
  const out = {};
  for (const k of await caches.keys()) out[k.replace(/^.*:(\w[\w-]*):[^:]*$/, '$1')] = (await (await caches.open(k)).keys()).length;
  return out;
});
ok(cached['runtime-prolog'] === 7 && !cached['runtime-haskell'], `offline: Prolog cached, Haskell not (${JSON.stringify(cached)})`);
await page.reload();
await page.waitForFunction(() => !!navigator.serviceWorker.controller);
await context.setOffline(true);
// A fresh page, so the worker and its files come from the cache.
const off = await context.newPage();
off.on('pageerror', (e) => errors.push(String(e)));
await off.goto(`${srv.url}/index.html#/item/reachable-prolog`);
await off.waitForSelector(editor);
await off.click('button:has-text("Tests ausführen")');
await off.waitForFunction(() => /^\d+ von 6/.test(document.querySelector('.report-head')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => {});
ok(/^\d+ von 6/.test((await off.locator('.report-head').first().textContent()) ?? ''), 'offline: Prolog runs the tests');
await context.setOffline(false);

ok(foreign.length === 0, `nothing fetched from another origin${foreign.length ? ': ' + foreign.join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
