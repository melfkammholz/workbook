// End-to-end check of chapters 18 to 23 (the last Prolog chapters) in headless Chromium: the chapters list their
// items, every item page shows its text without errors, a cross-reference into chapter 15 leads there, and the Prolog
// REPL of an exercise without a file handles negation, the cut, is/2, call/N and findall/3. The check-file solutions
// are run by test/e2e-solutions.mjs.
// Usage: node test/e2e-ch18-23.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]   (needs chapters 15 and 18 to 23 built)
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
const query = async (q) => {
  const before = await page.locator('.repl-log pre').count();
  await page.fill('.repl-input input', q);
  await page.press('.repl-input input', 'Enter');
  await page.waitForFunction((n) => document.querySelectorAll('.repl-log pre').length >= n + 2, before, { timeout: 30000 }).catch(() => {});
  return (await page.locator('.repl-log pre').allTextContents()).slice(before + 1).join('\n').replace(/\n/g, ' ');
};

// The chapters: items and sections; then every item page.
const items = [];
for (const [id, n, sections] of [
  ['18-negation', 7, ''],
  ['19-cut', 9, ''],
  ['20-arithmetic', 16, 'Rechnen mit is|Relationale und nicht-relationale Prädikate|Peano-Zahlen'],
  ['21-higher-order-predicates', 6, ''],
  ['22-encapsulation', 3, ''],
  ['23-logic-puzzles', 3, ''],
]) {
  await page.goto(`${srv.url}/index.html#/chapter/${id}`);
  await page.waitForSelector('.item-list.detailed');
  const links = await page.locator('.item-list.detailed li a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  ok(links.length === n, `${id}: ${links.length} items`);
  const s = (await page.locator('.item-list.detailed .item-section').allTextContents()).join('|');
  ok(s === sections, `${id}: sections ${s || '(none)'}`);
  items.push(...links);
}
let empty = [];
for (const href of items) {
  const before = errors.length;
  await page.goto(`${srv.url}/index.html${href.slice(href.indexOf('#'))}`);
  await page.waitForSelector('.pane-task, .checklist, main h1', { timeout: 15000 }).catch(() => {});
  const text = (await page.locator('main').innerText()).trim();
  if (text.length < 40 || errors.length > before) empty.push(href);
}
ok(empty.length === 0, `every item page shows its text (${items.length} pages${empty.length ? `; bad: ${empty.join(', ')}` : ''})`);

// forall: the cross-reference to chapter 15's not-member-bug carries its title and leads there.
await page.goto(`${srv.url}/index.html#/item/forall`);
const xref = page.locator('.pane-task a.wb-xref').first();
await xref.waitFor();
const xt = (await xref.innerText()).trim();
ok(xt.length > 0, `forall: xref titled (${xt})`);
await xref.click();
await page.waitForFunction(() => location.hash.endsWith('/not-member-bug'), null, { timeout: 5000 }).catch(() => {});
ok(page.url().endsWith('/item/not-member-bug'), `forall: xref leads to not-member-bug (${page.url().replace(/^.*#/, '#')})`);

// count-nodes: an exercise without a file; its REPL runs the chapters' new predicates.
await page.goto(`${srv.url}/index.html#/item/count-nodes`);
await page.waitForSelector('.load-dot.ok', { timeout: 30000 }).catch(() => {});
const q = [
  ['X is 6 * 7.', (a) => a.startsWith('X = 42')],
  ['X = 1 + 2, Y is X.', (a) => a.includes('X = 1+2') && a.includes('Y = 3')],
  ['\\+ member(4, [1,2,3]).', (a) => a.startsWith('true')],
  ['member(X, [1,2,3]), !.', (a) => a.startsWith('X = 1') && !a.includes('X = 2')],
  ['X is 2 ** 0.5, X > 1.4.', (a) => a.startsWith('X = 1.41')],
  ['call(plus(1), 2, X).', (a) => a.startsWith('X = 3')],
  ['findall(X-Y, (member(X,[1,2]), member(Y,[a,b])), L).', (a) => a.startsWith('L = [1-a,1-b,2-a,2-b]')],
  ['forall(member(X, [2,4]), 0 is X mod 2).', (a) => a.startsWith('true')],
  ['X is foo + 1.', (a) => /type|evaluable|error/i.test(a)],
];
for (const [goal, good] of q) {
  const a = await query(goal);
  ok(good(a), `REPL ${goal} → ${a}`);
}
await shot('ch20-count-nodes-repl');

await page.goto(`${srv.url}/index.html#/item/zebra`);
await page.waitForSelector('.code-panel > .editor .cm-content');
await shot('ch23-zebra');

ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
ok(foreign.length === 0, `no foreign requests${foreign.length ? `: ${foreign.slice(0, 3).join(' ')}` : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
