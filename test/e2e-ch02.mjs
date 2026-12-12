// End-to-end check of chapter 02 (built together with 01) in headless Chromium: sections in the chapter list, an
// exercise with a check file, an exercise with a read-only support module and GHC options, a lesson, a checklist.
// Usage: node test/e2e-ch02.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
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
const head = () => page.locator('.report-head').first().textContent();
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
// Other chapters may be built too; 02 must be.
const linked = await page.locator('.home-chapters a').count();
ok((await page.locator('.home-chapters a[href$="02-types"]').count()) === 1, 'home: chapter 02 linked');
ok(linked + (await page.locator('.home-chapters .unbuilt').count()) === 23, `home: 23 chapters listed, ${linked} available`);

await page.goto(`${srv.url}/index.html#/chapter/02-types`);
await page.waitForSelector('.item-list.detailed');
ok((await page.locator('.item-list.detailed li a').count()) === 12, 'chapter: 12 items');
const sections = await page.locator('.item-list.detailed .item-section').allTextContents();
ok(sections.join('|') === 'Reguläre Ausdrücke und Automaten|Vertiefung', `chapter: sections ${sections.join(', ')}`);
ok((await page.locator('.item-list.detailed .tag:has-text("Lektion")').count()) === 1, 'chapter: the lesson is marked');
await shot('ch02-chapter');

// An exercise with a check file: starter fails, the solution passes all 11 tests.
await page.goto(`${srv.url}/index.html#/item/todo-list`);
await page.waitForSelector(editor);
ok((await page.locator('a.wb-xref').first().textContent()) === 'Imperative Variablen in Haskell?', 'todo-list: xref into chapter 01');
let t = Date.now();
const h1 = await runTests('von 11|nicht');
console.log(`     first test run: ${((Date.now() - t) / 1000).toFixed(1)} s`);
ok(/^\d+ von 11 Tests bestanden$/.test(h1) && !h1.startsWith('11 '), `todo-list starter: ${h1}`);
await setCode(await solutionOf());
ok((await runTests('^11 von 11')) === '11 von 11 Tests bestanden', 'todo-list solution: 11 von 11');
await shot('ch02-todo-list');

// Support module: shown read-only beside the student's file, used by the tests and the REPL, with -XOverloadedStrings.
await page.goto(`${srv.url}/index.html#/item/brzozowski`);
await page.waitForSelector(editor);
ok((await page.locator('.wb-grid').count()) === 1, 'brzozowski: grid rendered');
ok((await page.locator('.wb-grid math').count()) >= 8, 'brzozowski: math in the grid');
const tabs = await page.locator('.code-head .tabs button').allTextContents();
ok(tabs.join('|') === 'Brzozowski.hs|RegExp.hs', `brzozowski: tabs ${tabs.join(', ')}`);
await page.click('.tabs button.given');
await page.waitForSelector('.editor-readonly');
ok((await page.locator('.editor-readonly .cm-content').innerText()).includes('module RegExp'), 'support tab shows RegExp.hs');
ok((await page.locator('.editor-readonly .cm-content').getAttribute('contenteditable')) === 'false', 'support tab is read-only');
await shot('ch02-support-tab');
await page.click('.tabs button:has-text("Brzozowski.hs")');
await page.waitForSelector(editor);
const h2 = await runTests('von 19|nicht');
ok(/^\d+ von 19 Tests bestanden$/.test(h2) && !h2.startsWith('19 '), `brzozowski starter: ${h2}`);
await setCode(await solutionOf());
ok((await runTests('^19 von 19')) === '19 von 19 Tests bestanden', 'brzozowski solution: 19 von 19');
await page.click('.dock-tabs button:has-text("REPL")');
await page.waitForSelector('.load-dot.ok', { timeout: 60000 });
await page.fill('.repl-input input', 'member "abcc" ("ab" :*: Kleene "c")');
await page.press('.repl-input input', 'Enter');
await page.waitForSelector('.repl-out, .repl-err', { timeout: 30000 });
ok((await page.locator('.repl-log pre').last().textContent()) === 'True', 'REPL: string literals as RegExp (OverloadedStrings)');
await page.fill('.repl-input input', 'brzozowski \'a\' "ab"');
await page.press('.repl-input input', 'Enter');
await page.waitForFunction(() => document.querySelectorAll('.repl-out, .repl-err').length >= 2, null, { timeout: 30000 });
console.log('     brzozowski \'a\' "ab" ->', await page.locator('.repl-log pre').last().textContent());
await shot('ch02-brzozowski');
// The student's work survives a reload.
await page.reload();
await page.waitForSelector(editor);
ok((await page.locator(editor).innerText()).includes('nullable Empty'), 'brzozowski: work survives a reload');

// A lesson: text only, xref back to the exercise.
await page.goto(`${srv.url}/index.html#/item/member-continuations`);
await page.waitForSelector('.item-lesson .item-body');
ok((await page.locator('.item-kind').textContent()).includes('Lektion'), 'lesson: kind says Lektion');
ok((await page.locator('.item-body a.wb-xref').first().textContent()) === 'Brzozowski-Ableitung formaler Sprachen', 'lesson: xref to the exercise');
ok((await page.locator('.item-body pre code.wb-hl span[style]').count()) > 5, 'lesson: code highlighted');
ok((await page.locator('.code-panel').count()) === 0, 'lesson: no code panel');
await shot('ch02-lesson');

// The checklist.
await page.goto(`${srv.url}/index.html#/item/selbstevaluation-datentypen`);
await page.waitForSelector('.question');
ok((await page.locator('.question').count()) === 3, 'checklist: 3 questions');
await shot('ch02-checklist');

ok(foreign.length === 0, `nothing fetched from another origin${foreign.length ? ': ' + foreign.join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
