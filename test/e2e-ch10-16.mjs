// End-to-end check of chapters 10 to 14 and 16 in headless Chromium: the chapters list their items, the eval-path
// widget (chapter 11) works, and a REPL statement reads stdin as chapter 12's programs do: a line typed for it, a
// prompt printed before the read, the end of input (Ctrl+D), an empty line. The check-file solutions are run by
// test/e2e-solutions.mjs.
// Usage: node test/e2e-ch10-16.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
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

// The chapters: items and sections.
for (const [id, n, sections] of [
  ['10-list-comprehensions', 5, ''],
  ['11-lazy-evaluation', 23, 'Grundlagen|Zyklische Daten|Unendliche Listen und Memoization|Reguläre Ausdrücke und Automaten|Differenzieren'],
  ['12-input-output', 11, 'Grundlagen|IO-Programme'],
  ['13-functors-monads', 51, 'Funktoren|Applicatives|Monaden|Fehlschläge|do-Notation|Monaden anwenden|Suchen|Reguläre Ausdrücke und Automaten|Parser|Vertiefung'],
  ['14-test-data-generation', 6, 'Reguläre Ausdrücke und Automaten'],
  ['16-programming-techniques', 7, 'Ein SAT-Löser'],
]) {
  await page.goto(`${srv.url}/index.html#/chapter/${id}`);
  await page.waitForSelector('.item-list.detailed');
  const count = await page.locator('.item-list.detailed li a').count();
  ok(count === n, `${id}: ${count} items`);
  const s = (await page.locator('.item-list.detailed .item-section').allTextContents()).join('|');
  ok(s === sections, `${id}: sections ${s || '(none)'}`);
}

// eval-path: under "innermost", a click on the outer call is refused, the rule's steps lead to the normal form.
await page.goto(`${srv.url}/index.html#/item/eval-strategies`);
await page.waitForSelector('.w-redex');
const paths = page.locator('.w-frame', { has: page.locator('.w-eval-term') });
ok((await paths.count()) === 4, `eval-path: four widgets (${await paths.count()})`);
const inner = paths.first();
const term = () => inner.locator('.w-eval-term').innerText();
await inner.locator('[aria-label="square (2 + 3)"]').click();
ok((await term()).trim() === 'square (2 + 3)' && (await inner.locator('.w-eval-msg.w-bad-text').count()) === 1, 'eval-path: innermost refuses the outer call');
await inner.locator('[aria-label="2 + 3"]').click();
ok((await term()).trim() === 'square 5', `eval-path: 2 + 3 worked out (${(await term()).trim()})`);
await inner.locator('[aria-label="square 5"]').click();
await inner.locator('[aria-label="5 * 5"]').click();
ok((await inner.locator('.w-eval-done').innerText()).includes('25'), 'eval-path: normal form 25');
await inner.locator('button:has-text("Von vorn")').click();
ok((await term()).trim() === 'square (2 + 3)', 'eval-path: from the start');
// outermostShared: the argument becomes a shared binding.
const shared = paths.nth(2);
await shared.locator('[aria-label="square (2 + 3)"]').click();
ok((await shared.locator('.w-eval-binds').innerText()).includes('2 + 3'), `eval-path: shared argument (${(await shared.locator('.w-eval-term').innerText()).replace(/\n/g, ' / ')})`);
// The map: every path, and a strategy's path on request.
const map = paths.nth(3);
const nodes = await map.locator('svg rect').count();
ok(nodes >= 4, `eval-path map: ${nodes} terms`);
const before = await map.locator('svg path').count();
await map.locator('.w-toggle').first().click();
ok((await map.locator('svg path').count()) > before, 'eval-path map: a strategy path drawn');
await map.scrollIntoViewIfNeeded();
await shot('ch11-eval-path');

// stdin in the REPL, in chapter 12.
await page.goto(`${srv.url}/index.html#/item/read-int`);
await page.waitForSelector(editor);
await page.click(editor);
await page.keyboard.press('Control+a');
await page.keyboard.insertText('readInt :: IO Int\nreadInt = fmap read getLine\n');
const input = page.locator('.repl-input input');
await input.click();
const outs = () => page.locator('.repl-out').allTextContents();
const outCount = () => page.locator('.repl-out').count();
const waitFor = (state) => page.waitForFunction((st) => document.querySelector('.repl-input input')?.dataset.state === st, state, { timeout: 60000 });
const say = async (text) => { await input.fill(text); await input.press('Enter'); };

await say('do { putStr "Zahl: "; n <- readInt; print (n + 1) }');
await waitFor('waiting');
ok((await outs()).at(-1) === 'Zahl:', `stdin: the prompt shows before the read (${JSON.stringify((await outs()).at(-1))})`);
await say('41');
await waitFor('ready');
ok((await page.locator('.repl-stdin').last().textContent()) === '41', 'stdin: the typed line shows');
ok((await outs()).at(-1) === '42', `stdin: readInt read 41 (${(await outs()).at(-1)})`);

// Words until the end of input (liebe-harry), with an empty line in between.
let n = await outCount();
await say('getContents >>= print . length . words');
await waitFor('waiting');
await say('Liebe Harry');
await waitFor('waiting');
await say('');
await waitFor('waiting');
await input.fill('Liebe');
await input.press('Control+d');
await page.waitForFunction((k) => document.querySelectorAll('.repl-out').length > k, n, { timeout: 30000 });
ok((await outs()).at(-1) === '3', `stdin: Ctrl+D ends the input (${(await outs()).at(-1)})`);
ok((await page.locator('.repl-stdin').last().textContent()) === 'Liebe Harry\n\nLiebe', 'stdin: the typed lines show, the empty one too');

// Waiting for input is not a timeout (20 s): wait 22 s.
n = await outCount();
await say('getLine >>= putStrLn . reverse');
await waitFor('waiting');
await page.waitForTimeout(22000);
await say('olleh');
await page.waitForFunction((k) => document.querySelectorAll('.repl-out').length > k, n, { timeout: 30000 });
ok((await outs()).at(-1) === 'hello', 'stdin: waiting 22 s for input does not time out');
ok(!(await page.locator('.repl-err').allTextContents()).some((e) => e.includes('Zeit')), 'stdin: no timeout message');
// A statement that reads nothing still works afterwards, and its stdin starts empty again.
await say('getLine');
await waitFor('waiting');
await input.press('Control+d');
await page.waitForFunction(() => [...document.querySelectorAll('.repl-err')].some((e) => e.textContent.includes('end of file')), null, { timeout: 30000 });
ok(true, 'stdin: end of input at once gives the end-of-file error');
await page.locator('.repl').scrollIntoViewIfNeeded();
await shot('ch12-stdin');

ok(foreign.length === 0, `nothing fetched from another origin${foreign.length ? ': ' + foreign.join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
