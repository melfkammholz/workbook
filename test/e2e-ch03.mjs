// End-to-end check of chapter 03 (built together with 01 and 02) in headless Chromium: every exercise with a check
// file fails on its starter and passes on its solution; hints, draft notes, extra material and code-only exercises.
// Usage: node test/e2e-ch03.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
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
let fails = 0;
const ok = (cond, label) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) fails++; };
const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
const editor = '.code-panel > .editor .cm-content';
const setCode = async (s) => {
  await page.click(editor);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(s);
};
const head = async () => (await page.locator('.report-head').first().textContent()) ?? '';
const runTests = async (expect) => {
  await page.click('button:has-text("Tests ausführen")');
  await page.waitForFunction((e) => document.querySelector('.report-head')?.textContent?.match(e), expect, { timeout: 180000 }).catch(() => {});
  return head();
};
const solutionOf = async () => {
  await page.click('button:has-text("Lösung zeigen")');
  const s = await page.evaluate(() => document.querySelector('.solution .cm-content').cmTile.view.state.doc.toString());
  await page.click('button:has-text("Lösung ausblenden")');
  return s;
};

await page.goto(`${srv.url}/index.html`);
await page.waitForSelector('.home-chapters');
// Other chapters may be built too; 03 must be.
const linked = await page.locator('.home-chapters a').count();
ok((await page.locator('.home-chapters a[href$="03-polymorphism"]').count()) === 1, 'home: chapter 03 linked');
ok(linked + (await page.locator('.home-chapters .unbuilt').count()) === 23, `home: 23 chapters listed, ${linked} available`);

await page.goto(`${srv.url}/index.html#/chapter/03-polymorphism`);
await page.waitForSelector('.item-list.detailed');
const n = await page.locator('.item-list.detailed li a').count();
ok(n === 29, `chapter: ${n} items`);
const sections = await page.locator('.item-list.detailed .item-section').allTextContents();
ok(sections.join('|') === 'Typen und Typkonstruktoren|Polymorphe Listen|Arbeiten mit Listen|Bäume|Größere Aufgaben|Differenzieren', `chapter: sections ${sections.join(', ')}`);
await shot('ch03-chapter');

// Each exercise with a check file: the starter does not pass everything, the solution does.
for (const id of ['gcd-pf', 'mergesort', 'rational-numbers', 'symbolic-differentiation']) {
  await page.goto(`${srv.url}/index.html#/item/${id}`);
  await page.waitForSelector(editor);
  const t = Date.now();
  const h1 = await runTests('von \\d+|nicht|Fehler');
  const m1 = h1.match(/^(\d+) von (\d+)/);
  ok(!m1 || m1[1] !== m1[2], `${id} starter: ${h1}`);
  await setCode(await solutionOf());
  const h2 = await runTests('^(\\d+) von \\1 ');
  const m2 = h2.match(/^(\d+) von (\d+)/);
  ok(m2 && m2[1] === m2[2], `${id} solution: ${h2} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  await shot(`ch03-${id}`);
}

// Hints: gcd-pf has one, and it is not shown in the task text.
await page.goto(`${srv.url}/index.html#/item/gcd-pf`);
await page.waitForSelector(editor);
ok(!(await page.locator('.pane-task').innerText()).includes('#hint'), 'gcd-pf: no raw hint markup');
ok((await page.locator('button:has-text("Tipp zeigen")').count()) >= 1, 'gcd-pf: hint button');

// Draft notes are removed at build.
await page.goto(`${srv.url}/index.html#/item/symbolic-differentiation`);
await page.waitForSelector('.pane-task');
ok(!(await page.locator('.pane-task').innerText()).includes('Maybe-Monade'), 'symbolic-differentiation: draft note removed');

// Code exercises with neither starter file nor checks: an empty Haskell editor, no test button.
for (const id of ['idiomatic-iteration', 'safe-index', 'tree-path']) {
  await page.goto(`${srv.url}/index.html#/item/${id}`);
  await page.waitForSelector(editor);
  ok((await page.locator('button:has-text("Tests ausführen")').count()) === 0, `${id}: editor, no test button`);
}
await shot('ch03-tree-path');

// PartialFunctions.hs: a starter file without checks; the REPL loads it.
await page.goto(`${srv.url}/index.html#/item/partial-functions`);
await page.waitForSelector(editor);
ok((await page.locator(editor).innerText()).length > 0, 'partial-functions: starter file shown');
await page.click('.dock-tabs button:has-text("REPL")');
const loaded = await page.waitForSelector('.load-dot.ok, .load-dot.err', { timeout: 60000 }).then((e) => e.getAttribute('class'));
ok(loaded.includes('ok'), `partial-functions: starter loads in the REPL (${loaded})`);

ok(foreign.length === 0, `nothing fetched from another origin${foreign.length ? ': ' + foreign.join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
