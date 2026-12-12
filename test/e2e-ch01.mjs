// End-to-end check of a built chapter 01 in headless Chromium: pages render, tests run against the starter and the
// solution, the REPL evaluates, work survives a reload, nothing is fetched from another origin.
// Usage: node test/e2e-ch01.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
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

await page.goto(`${srv.url}/index.html`);
await page.waitForSelector('.home-chapters');
// Other chapters may be built too; only chapter 01 must be.
const linked = await page.locator('.home-chapters a').count();
ok((await page.locator('.home-chapters a[href$="01-expressions-functions"]').count()) === 1, 'home: chapter 01 is linked');
ok(linked + (await page.locator('.home-chapters .unbuilt').count()) === 23, `home: 23 chapters listed, ${linked} available`);
await shot('home');

await page.click('.home-chapters a[href$="01-expressions-functions"]');
await page.waitForSelector('.item-list.detailed');
ok((await page.locator('.item-list.detailed li a').count()) === 16, 'chapter: 16 items');
ok((await page.locator('.wb-cite-work').count()) === 4, 'chapter: intro with 4 works');
await shot('chapter');

// A written answer, saved across a reload.
await page.goto(`${srv.url}/index.html#/item/let-evaluation`);
await page.waitForSelector('textarea');
ok((await page.locator('pre code.wb-hl span[style]').count()) > 5, 'let-evaluation: code block highlighted');
await page.fill('textarea', 'Nur v, x und y.');
await page.click('.status-button');
await page.click('[role="menuitemradio"]:has-text("In Arbeit")');
ok((await page.locator('.status-options').count()) === 0, 'status menu closes after a choice');
await page.waitForTimeout(500);
await page.reload();
await page.waitForSelector('textarea');
ok((await page.inputValue('textarea')) === 'Nur v, x und y.', 'answer survives a reload');
ok(await page.locator('.status-button:has-text("In Arbeit")').count() === 1, 'status survives a reload');
ok((await page.locator('.pane-task').count()) === 1 && (await page.locator('.pane-work textarea').count()) === 1, 'written answer: task and answer side by side');
ok(await page.locator('.rail .current .ring-progress').count() === 1, 'rail shows the status ring');
await shot('written-answer');

// xref filled in.
await page.goto(`${srv.url}/index.html#/item/slot-machine`);
await page.waitForSelector('.code-panel');
ok((await page.locator('a.wb-xref').first().textContent()) === 'Imperative Variablen in Haskell?', 'slot-machine: xref title filled in');

// Tests against the starter, then the solution.
await page.goto(`${srv.url}/index.html#/item/binary-exponentiation`);
await page.waitForSelector('.code-panel .cm-content');
ok(await page.locator('.pane-task .remarks').count() === 1, 'binary-exponentiation: remark in the task pane');
ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'split view fits the window');
ok(/^\d+ \/ 16$/.test(await page.locator('.pager-at').textContent()), `pager: ${await page.locator('.pager-at').textContent()}`);
let t = Date.now();
await page.click('button:has-text("Tests ausführen")');
await page.waitForSelector('.test-report', { timeout: 180000 });
console.log(`     first test run (boot + load + run): ${((Date.now() - t) / 1000).toFixed(1)} s`);
const head1 = await page.locator('.report-head').first().textContent();
ok(/^\d+ von 9 Tests bestanden$/.test(head1) && !head1.startsWith('9 '), `starter: ${head1}`);
ok((await page.locator('.report-note:has-text("not implemented")').count()) === 1, 'starter: "not implemented" reported once');
await shot('tests-starter');

await page.click('button:has-text("Lösung zeigen")');
const solution = await page.evaluate(() => document.querySelectorAll('.solution .cm-content')[0].innerText);
await shot('solution');
await page.click('button:has-text("Lösung ausblenden")');
// Type the solution into the editor (replace all).
await page.click('.code-panel > .editor .cm-content');
await page.keyboard.press('Control+A');
await page.keyboard.press('Delete');
await page.evaluate((s) => navigator.clipboard?.writeText?.(s), solution).catch(() => {});
await page.locator('.code-panel > .editor .cm-content').evaluate((el, s) => {
  const view = el.closest('.cm-editor').cmView?.view;
  if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: s } });
}, solution);
if (!(await page.locator('.code-panel > .editor .cm-content').innerText()).includes('even n')) await page.keyboard.insertText(solution);
t = Date.now();
await page.click('button:has-text("Tests ausführen")');
await page.waitForFunction(() => document.querySelector('.report-head')?.textContent?.startsWith('9 von 9'), null, { timeout: 120000 }).catch(() => {});
const head2 = await page.locator('.report-head').first().textContent();
ok(head2 === '9 von 9 Tests bestanden', `solution: ${head2} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
await shot('tests-solution');

// REPL: loads the code by itself.
await page.click('.dock-tabs button:has-text("REPL")');
await page.waitForSelector('.load-dot.ok', { timeout: 30000 });
await page.fill('.repl-input input', 'power 2 100');
await page.press('.repl-input input', 'Enter');
await page.waitForSelector('.repl-out', { timeout: 30000 });
ok((await page.locator('.repl-out').last().textContent()) === '1267650600228229401496703205376', 'REPL: power 2 100');
await page.fill('.repl-input input', ':t power');
await page.press('.repl-input input', 'Enter');
await page.waitForFunction(() => document.querySelectorAll('.repl-out').length >= 2, null, { timeout: 30000 });
console.log('     :t power ->', await page.locator('.repl-out').last().textContent());
await shot('repl');

// Interrupting the REPL: Ctrl+C ends an endless evaluation at once; the REPL then works again.
const setCode = async (s) => {
  await page.click('.code-panel > .editor .cm-content');
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(s);
};
await page.fill('.repl-input input', 'mapM_ print [1..]');
await page.press('.repl-input input', 'Enter');
await page.waitForSelector('.repl-stop', { timeout: 10000 });
await page.waitForTimeout(1500);
const liveLast = () => page.evaluate(() => [...document.querySelectorAll('.repl-out')].at(-1)?.textContent.split('\n').at(-1));
const live1 = await liveLast();
await page.waitForTimeout(500);
const live2 = await liveLast();
ok(/^\d+$/.test(live1 ?? '') && Number(live2) > Number(live1) && Number(live1) > 100, `REPL: output shows while it runs (${live1}, then ${live2})`);
console.log('     ' + ((await page.locator('.repl-note').first().textContent().catch(() => '')) || 'no lines left out'));
await shot('repl-busy');
t = Date.now();
await page.press('.repl-input input', 'Control+c');
await page.waitForFunction(() => [...document.querySelectorAll('.repl-err')].some((e) => e.textContent === 'Abgebrochen.'), null, { timeout: 5000 }).catch(() => {});
const stopMs = Date.now() - t;
ok((await page.locator('.repl-err').last().textContent()) === 'Abgebrochen.' && stopMs < 2000, `REPL: Ctrl+C interrupts (${stopMs} ms)`);
ok(/^\d+(\n\d+)*$/.test((await page.locator('.repl-out').last().textContent()) ?? '') && (await page.locator('.repl-out').last().textContent()).split('\n').length <= 2000, 'REPL: the last lines up to the interrupt are kept');
ok((await page.locator('.repl-stop').count()) === 0, 'REPL: stop button gone');
t = Date.now();
await page.fill('.repl-input input', 'power 2 10');
await page.press('.repl-input input', 'Enter');
await page.waitForFunction(() => document.querySelector('.repl-log pre:last-of-type')?.textContent === '1024', null, { timeout: 60000 }).catch(() => {});
ok((await page.locator('.repl-log pre').last().textContent()) === '1024', `REPL works after the interrupt (${((Date.now() - t) / 1000).toFixed(1)} s)`);
// The stop button, on a loop the interpreter cannot interrupt by itself (it does not allocate).
await page.fill('.repl-input input', 'let spin x = spin x :: Int in spin 0');
await page.press('.repl-input input', 'Enter');
await page.waitForSelector('.repl-stop', { timeout: 10000 });
await page.waitForTimeout(1000);
await page.click('.repl-stop');
await page.waitForFunction(() => document.querySelector('.repl-log pre:last-of-type')?.textContent === 'Abgebrochen.', null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.repl-log pre').last().textContent()) === 'Abgebrochen.', 'REPL: stop button interrupts a tight loop');
await shot('repl-interrupted');

// Stopping a test run that does not end.
await page.click('.dock-tabs button:has-text("Tests")');
await setCode('module BinaryExponentiation (power) where\n\npower :: Num a => a -> Integer -> a\npower x n = power x n\n');
await page.click('button:has-text("Tests ausführen")');
await page.waitForSelector('button.run.stop', { timeout: 10000 });
await page.waitForTimeout(4000);
await shot('tests-running');
t = Date.now();
await page.click('button.run.stop');
await page.waitForSelector('button.run.primary', { timeout: 5000 }).catch(() => {});
ok((await page.locator('button.run.primary').count()) === 1 && Date.now() - t < 2000, `tests: Stopp ends the run (${Date.now() - t} ms)`);
ok((await page.locator('.report-head').first().textContent()) === 'Du hast den Lauf gestoppt.', 'tests: the report says it was stopped');
await shot('tests-stopped');
// Stopped while waiting: Ctrl+Enter, then Stopp at once, before Haskell even got to it.
await setCode(solution);
await page.click('button:has-text("Tests ausführen")');
await page.waitForFunction(() => document.querySelector('.report-head')?.textContent?.startsWith('9 von 9'), null, { timeout: 120000 }).catch(() => {});
ok((await page.locator('.report-head').first().textContent()) === '9 von 9 Tests bestanden', 'tests pass again after the stop');
await page.click('button:has-text("Tests ausführen")');
await page.click('button.run.stop');
ok((await page.locator('.report-head').first().textContent({ timeout: 3000 })) === 'Du hast den Lauf gestoppt.', 'tests: stopped right after the start');
await page.click('button:has-text("Tests ausführen")');
await page.waitForFunction(() => document.querySelector('.report-head')?.textContent?.startsWith('9 von 9'), null, { timeout: 120000 }).catch(() => {});
ok((await page.locator('.report-head').first().textContent()) === '9 von 9 Tests bestanden', 'tests run normally after that');

// Compile error.
await page.locator('.code-panel > .editor .cm-content').click();
await page.keyboard.press('Control+End');
await page.keyboard.insertText('\noops :: Int\noops = "x"\n');
await page.click('button:has-text("Tests ausführen")');
await page.waitForFunction(() => document.querySelector('.report-head')?.textContent?.includes('nicht übersetzen'), null, { timeout: 60000 }).catch(() => {});
ok((await page.locator('.report-head').first().textContent({ timeout: 5000 }).catch(() => '')) === 'Dein Code lässt sich nicht übersetzen', 'compile error reported');
console.log('     ' + (await page.locator('.test-report').textContent()).slice(0, 300));
await shot('compile-error');

// Scratch editor (no file): REPL on the student's definitions.
await page.goto(`${srv.url}/index.html#/item/slot-machine`);
await page.waitForSelector('.code-panel .cm-content');
await page.click('.code-panel .cm-content');
await page.keyboard.insertText('slotMachine :: Int -> ((Int, Int, Int), Int)\nslotMachine s = (((s + 5) `mod` 3, (s + 7) `mod` 3, (s + 11) `mod` 3), s + 11)\n');
await page.waitForSelector('.load-dot.ok', { timeout: 60000 });
await page.fill('.repl-input input', 'slotMachine 1');
await page.press('.repl-input input', 'Enter');
await page.waitForSelector('.repl-out, .repl-err', { timeout: 30000 });
ok((await page.locator('.repl-out').last().textContent().catch(() => '')) === '((0,2,0),12)', 'scratch REPL: slotMachine 1');
await shot('scratch');

// Checklist.
await page.goto(`${srv.url}/index.html#/item/selbstevaluation-typklassen`);
await page.waitForSelector('.question');
ok((await page.locator('.question').count()) === 3, 'checklist: 3 questions');
await page.locator('.question').nth(1).locator('button:has-text("Größtenteils")').click();
await page.waitForTimeout(500);
await page.reload();
await page.waitForSelector('.question');
ok((await page.locator('.question').nth(1).locator('button.on').textContent()) === 'Größtenteils', 'checklist rating survives a reload');
await shot('checklist');

// Narrow screen and dark mode.
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${srv.url}/index.html#/item/binary-exponentiation`);
await page.waitForSelector('.code-panel');
await shot('mobile');
await page.locator('.code-panel').scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/mobile-editor.png` });
await page.emulateMedia({ colorScheme: 'dark' });
await page.setViewportSize({ width: 1400, height: 950 });
await page.goto(`${srv.url}/index.html#/item/imperative-variables`);
await page.waitForSelector('.text');
await shot('dark');

ok(foreign.length === 0, `nothing fetched from another origin${foreign.length ? ': ' + foreign.join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
