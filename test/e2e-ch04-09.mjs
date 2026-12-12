// End-to-end check of chapters 04, 05, 07, 08 and 09 in headless Chromium: the chapters list their items, the widgets
// they brought (flow, bracketing, open-question) work, and a shared group spans chapters 04 and 08. The check-file
// solutions are run by test/e2e-solutions.mjs.
// Usage: node test/e2e-ch04-09.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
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
const doc = () => page.evaluate((s) => document.querySelector(s).cmTile.view.state.doc.toString(), editor);

// The chapters: items and sections.
for (const [id, n, sections] of [
  ['04-pattern-matching', 9, 'Guards|Lineare Gleichungssysteme|Vertiefung'],
  ['05-testing', 14, 'Eigenschaften mit QuickCheck testen|Mehr zu QuickCheck'],
  ['07-abstract-data-types', 20, 'Grundlagen|Gesetze|ADTs angeben'],
  ['08-type-classes', 36, 'Grundlagen|Instanzen|Größere Aufgaben|Differenzieren|Lineare Gleichungssysteme|Polynome und Eigenwerte|Vertiefung'],
  ['09-sequences', 5, ''],
]) {
  await page.goto(`${srv.url}/index.html#/chapter/${id}`);
  await page.waitForSelector('.item-list.detailed');
  const count = await page.locator('.item-list.detailed li a').count();
  ok(count === n, `${id}: ${count} items`);
  const s = (await page.locator('.item-list.detailed .item-section').allTextContents()).join('|');
  ok(s === sections, `${id}: sections ${s || '(none)'}`);
}

// flow: nine boxes, ten arrows, the labels of the arrows.
await page.goto(`${srv.url}/index.html#/item/quickcheck-eigenschaften`);
await page.waitForSelector('.w-flow');
ok((await page.locator('.w-flow svg > g').count()) === 9, 'flow: 9 boxes');
ok((await page.locator('.w-flow svg > path').count()) === 10, 'flow: 10 arrows');
ok((await page.locator('.w-flow .w-flow-label').allTextContents()).filter((l) => l === 'ja').length === 3, 'flow: three arrows labelled "ja"');
await page.locator('.w-flow').scrollIntoViewIfNeeded();
await shot('ch05-flow');

// bracketing: results from the build, and what the choices say.
await page.goto(`${srv.url}/index.html#/item/assoziativitaet-monoide`);
await page.waitForSelector('.w-chips');
const trace = () => page.locator('.w-trace').innerText();
ok((await trace()).replace(/\s+/g, ' ').includes('foldr (+) 0 [1, 2, 3] = 1 + (2 + (3 + 0)) = 6'), 'bracketing: foldr bracketed, with its value');
const frame = page.locator('.w-frame', { has: page.locator('.w-chips') });
await frame.locator('.w-choice').first().locator('button:has-text("(++)")').click();
await frame.locator('.w-choice').nth(1).locator('button:has-text(\'"!"\')').click();
const t2 = (await trace()).replace(/\s+/g, ' ');
ok(t2.includes('= "abc!"') && t2.includes('= "!abc"'), `bracketing: (++) with "!" gives two results (${t2})`);
ok((await page.locator('.w-chip.no').allTextContents()).join('|') === 'Startwert neutral: nein|foldr = foldl: nein', 'bracketing: not neutral, not equal');
await frame.locator('.w-choice').first().locator('button:has-text("(-)")').click();
ok((await frame.innerText()).includes('nicht assoziativ'), 'bracketing: (-) is not associative');
ok(!(await trace()).includes('⚠'), 'bracketing: every result computed');
await frame.scrollIntoViewIfNeeded();
await shot('ch08-bracketing');

// open-question: the answer behind a button.
await page.goto(`${srv.url}/index.html#/item/typklassen-einstieg`);
await page.waitForSelector('.w-open-question');
const q = page.locator('.w-open-question');
ok(!(await q.innerText()).includes('ohne `Ord`') && !(await q.innerText()).includes('ohne Ord'), 'open-question: answer hidden');
await q.locator('button:has-text("Antwort zeigen")').click();
ok((await q.locator('.w-answer-shown').innerText()).includes('sort'), 'open-question: answer shown');
await q.scrollIntoViewIfNeeded();
await shot('ch08-open-question');

// A group across chapters: block-matrices (04) and tropical (08) share LinearAlgebra.hs.
await page.goto(`${srv.url}/index.html#/item/block-matrices`);
await page.waitForSelector(editor);
ok((await page.locator('.code-head .tabs button').allTextContents()).join('|') === 'LinearAlgebra.hs|Tropical.hs', 'block-matrices: two files');
await page.click(editor);
await page.keyboard.press('Control+Home');
await page.keyboard.insertText('-- from block-matrices\n');
await page.waitForTimeout(500);
await page.goto(`${srv.url}/index.html#/item/tropical`);
await page.waitForSelector(editor);
ok((await doc()).startsWith('-- from block-matrices'), 'tropical: sees the edit made in block-matrices');
page.once('dialog', (d) => d.accept());
await page.click('button:has-text("Neu beginnen")');
await page.waitForTimeout(300);
ok(!(await doc()).includes('-- from block-matrices'), 'tropical: start over resets the shared file');

ok(foreign.length === 0, `nothing fetched from another origin${foreign.length ? ': ' + foreign.join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
