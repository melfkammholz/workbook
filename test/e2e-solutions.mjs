// Every exercise with a check file in the given chapters, in headless Chromium: the starter does not pass every test,
// the solution (each file's, as "Lösung zeigen" shows it) does. Each exercise starts with an empty store. In a shared
// group the build's solution has the group's earlier exercises solved too (lr-decomposition multiplies matrices as
// block-matrices taught), so a later exercise's solution passes by itself.
// Usage: node test/e2e-solutions.mjs <dist-dir> <screenshot-dir> <chapter-id>...
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = await import('playwright').catch(() => createRequire('/home/melf/Desktop/wb/workbook/package.json')('playwright'));

const [dist, shots, ...chapters] = process.argv.slice(2);
const srv = await serve(dist);
const browser = await chromium.launch();
let fails = 0;
const ok = (cond, label) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) fails++; };
const editor = '.code-panel > .editor .cm-content';
// Refactorings: the starter already does the right thing, the exercise asks to write it differently.
const STARTER_PASSES = new Set(['semitone-append']);

/** What the files hold when solved: each file's solution, or its starter if it has nothing to reveal. */
const solvedFiles = (it) => new Map(it.code.files.map((f) => [f.path, f.solution ?? f.starter]));

for (const ch of chapters) {
  const data = JSON.parse(readFileSync(`${dist}/data/chapters/${ch}.json`, 'utf8'));
  for (const it of data.items) {
    if (it.kind !== 'exercise' || !it.code?.check) continue;
    const context = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const head = async () => (await page.locator('.report-head').first().textContent()) ?? '';
    // A run is over when the stop button is gone again; the report of the run before stays up meanwhile.
    const runTests = async () => {
      await page.click('button:has-text("Tests ausführen")');
      await page.waitForSelector('.run.stop', { timeout: 5000 }).catch(() => {});
      await page.waitForSelector('.run.stop', { state: 'detached', timeout: 240000 }).catch(() => {});
      return head();
    };
    await page.goto(`${srv.url}/index.html#/item/${it.id}`);
    await page.waitForSelector(editor);
    const t = Date.now();
    const h1 = await runTests();
    const m1 = h1.match(/^(\d+) von (\d+)/);
    ok(STARTER_PASSES.has(it.id) ? !!m1 && m1[1] === m1[2] : !m1 || m1[1] !== m1[2], `${ch} ${it.id} starter: ${h1}`);
    for (const [path, text] of solvedFiles(it)) {
      const f = it.code.files.find((g) => g.path === path);
      if (text === f.starter) continue;
      if (it.code.files.length > 1) await page.click(`.code-head .tabs button:text-is("${path}")`);
      await page.click(editor);
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Delete');
      await page.keyboard.insertText(text);
    }
    const h2 = await runTests();
    const m2 = h2.match(/^(\d+) von (\d+)/);
    const pass = m2 && m2[1] === m2[2];
    ok(pass, `${ch} ${it.id} solution: ${h2} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    if (!pass) {
      console.log((await page.locator('.dock').innerText()).slice(0, 3000));
      await page.screenshot({ path: `${shots}/solution-${it.id}.png`, fullPage: true });
    }
    ok(errors.length === 0, `${it.id}: no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await context.close();
  }
}
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
