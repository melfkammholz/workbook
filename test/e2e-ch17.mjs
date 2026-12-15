// End-to-end check of chapter 17 (built with 15 and 16), in headless Chromium: the chapter's items, the cetz pictures
// of the SLD lesson, and the SLD tree exercise: sldcheck in a Worker, the tree drawn as it is written, syntax errors,
// the check with every problem marked in the editor and the picture, and the ways between text and picture.
// Usage: node test/e2e-ch17.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
import { serve } from './serve.mjs';
import { chromium } from 'playwright';

const [dist, shots = new URL('../.runtime/screenshots', import.meta.url).pathname] = process.argv.slice(2);
const srv = await serve(dist);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
const foreign = [];
await context.route('**/*', (r) => (r.request().url().startsWith(srv.url) ? r.continue() : (foreign.push(r.request().url()), r.abort())));
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept());
let fails = 0;
const ok = (cond, label) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) fails++; };
const shot = (name) => page.screenshot({ path: `${shots}/${name}.png` });
const editor = '.code-panel > .editor .cm-content';
const view = (sel) => `document.querySelector(${JSON.stringify(sel)}).cmTile.view`;
const cursorLine = () => page.evaluate((v) => { const w = eval(v); return w.state.doc.lineAt(w.state.selection.main.head).number; }, view(editor));
const setCode = async (s) => {
  await page.click(editor);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(s);
};
const nodes = () => page.locator('.sld-view [data-node]').count();
const waitNodes = (n) => page.waitForFunction((n) => document.querySelectorAll('.sld-view [data-node]').length === n, n, { timeout: 15000 }).then(() => true, () => false);
const check = async (expect) => {
  await page.click('button:has-text("Baum prüfen")');
  await page.waitForFunction((e) => document.querySelector('.sld-findings .report-head')?.textContent.match(e), expect, { timeout: 30000 }).catch(() => {});
  return (await page.locator('.sld-findings .report-head').textContent().catch(() => '')) ?? '';
};

// ── the chapter ──
await page.goto(`${srv.url}/index.html#/chapter/17-computation`);
await page.waitForSelector('.item-list.detailed');
const n = await page.locator('.item-list.detailed li a').count();
ok(n === 76, `chapter: ${n} items`);
const sections = await page.locator('.item-list.detailed .item-section').allTextContents();
ok(sections.join('|') === 'Terme und Substitutionen|Unifikation|SLD-Resolution|Typen und Unifikation|Auswertung in Prolog', `chapter: sections ${sections.join('|')}`);

// ── the lesson's pictures (cetz) ──
await page.goto(`${srv.url}/index.html#/item/sld-trees`);
await page.waitForSelector('.sheet svg');
ok((await page.locator('.sheet svg').count()) >= 1, 'lesson sld-trees: its picture is drawn');

// ── the SLD trees in the lessons: the exercises' viewer, all of the width in view, and the page scrolls past it ──
for (const [id, count] of [['sld-trees', 13], ['sld-loesungen', 4]]) {
  await page.goto(`${srv.url}/index.html#/item/${id}`);
  ok(await waitNodes(count), `lesson ${id}: the tree is drawn (${await nodes()})`);
  const pic = page.locator('.sld-in-text');
  await pic.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const out = await pic.evaluate((el) => { const r = el.getBoundingClientRect(); return [...el.querySelectorAll('[data-node]')].filter((n) => { const b = n.getBoundingClientRect(); return b.left < r.left || b.right > r.right || b.top < r.top || b.bottom > r.bottom; }).length; });
  ok(out === 0, `lesson ${id}: every node is in view (${out} outside)`);
  await pic.screenshot({ path: `${shots}/ch17-${id}.png` });
}
await page.goto(`${srv.url}/index.html#/item/sld-trees`);
await waitNodes(13);
await page.locator('.sld-in-text').hover();
const drawnAt = await page.locator('.sld-view svg > g').getAttribute('transform');
const top = () => page.locator('.sld-in-text').evaluate((el) => el.getBoundingClientRect().top);
const topBefore = await top();
await page.mouse.wheel(0, 150);
await page.waitForTimeout(300);
ok((await top()) < topBefore && (await page.locator('.sld-view svg > g').getAttribute('transform')) === drawnAt, 'lesson sld-trees: the wheel scrolls the page, not the tree');

// ── the unification widgets: stepped to the end ──
const open = async (id, sel) => {
  await page.goto(`${srv.url}/index.html#/item/${id}`);
  await page.waitForSelector(sel);
  return page.locator('.w-thread', { has: page.locator(sel) }).first();
};
const toEnd = async (w) => {
  const n = Number((await w.locator('.w-pager span').innerText()).match(/von (\d+)/)[1]);
  for (let i = 1; i < n; i++) await w.locator('.w-pager button').last().click();
  return (await w.locator('.w-u-explain').innerText()).replace(/\s+/g, ' ');
};
const subst = await open('terme-substitutionen', '.w-u-tree');
const result = await toEnd(subst);
ok(result.includes('p(f(Y), [2, 3], Z)') && (await subst.locator('.w-u-sigma').count()) === 0, `substitution: ${result}`);
await subst.screenshot({ path: `${shots}/ch17-substitution.png` });
const diff = await open('unstimmigkeitsmenge', '.w-u-lines');
for (const [i, ds] of ['{Y, c}', '{Xs, [3]}', '{g(a, b), g(a)}'].entries()) {
  await diff.locator('.w-choice button').nth(i).click();
  const said = await toEnd(diff);
  const lines = (await diff.locator('.w-u-lines').innerText()).split('\n');
  ok(said.includes(ds) && lines[0].length === lines[1].length, `disagreement ${i + 1}: ${said}`);
}
await diff.screenshot({ path: `${shots}/ch17-disagreement.png` });
const algo = await open('unifikationsalgorithmus', '.w-u-table');
for (const [i, end] of ['allgemeinster Unifikator', 'allgemeinster Unifikator', 'a und b sind verschieden. Der Algorithmus gibt "fail" aus', 'Z kommt in h(h(Z)) vor. Der Algorithmus gibt "fail" aus'].entries()) {
  await algo.locator('.w-choice button').nth(i).click();
  const said = await toEnd(algo);
  ok(said.includes(end) && (await algo.locator('.w-u-table .w-invisible').count()) === 0, `unification ${i + 1}: ${said}`);
}
await algo.locator('.w-choice button').first().click();
ok((await algo.locator('.w-u-table .w-invisible').count()) === 12, 'unification: another example starts over');
await toEnd(algo);
await algo.locator('.w-pager button').first().click();
ok((await algo.locator('.w-u-changed').count()) === 2 && (await algo.locator('.w-u-new').count()) === 1, 'unification: the new binding and the two changed ones are marked');
await algo.screenshot({ path: `${shots}/ch17-unification.png` });

// ── the SLD exercise ──
await page.goto(`${srv.url}/index.html#/item/sld-tree-member`);
await page.waitForSelector('.sld-panel');
const tabs = await page.locator('.sld-panel .tabs [role=tab]').allTextContents();
ok(tabs.join('|') === 'member.sld|member.pl', `tabs: ${tabs.join('|')}`);
ok((await page.locator('.dock-sld [role=tab][aria-selected=true]').textContent()) === 'Baum', 'dock: the tree first');
ok(await waitNodes(1), `starter: the query is drawn as one node (${await nodes()})`);
ok((await page.locator('.sld-view [data-node]').first().getAttribute('aria-label'))?.includes('member(X, [1, 2])'), 'starter: the node is the query');
ok((await page.locator('.sld-panel .cm-line').first().locator('span').count()) > 0, 'editor: the notation is highlighted');
await shot('ch17-sld-starter');

// The reference solution, from "Lösungsvorschlag zeigen": its picture is drawn too.
await page.click('button:has-text("Lösungsvorschlag zeigen")');
const solution = await page.evaluate((v) => eval(v).state.doc.toString(), view('.solution .cm-content'));
ok(solution.includes('| member(X1, [X1|_1]).') && !solution.includes('#ifndef'), 'solution: the whole tree, without the TEMPLATE lines');
ok(await waitNodes(8), `solution: drawn with 8 nodes (${await nodes()})`);
await page.click('button:has-text("Lösungsvorschlag ausblenden")');
ok(await waitNodes(1), 'hidden again: the picture is the student\'s tree');

// A syntax error: said above the picture, marked in the editor, the last tree stays, faded.
await page.click(editor);
await page.keyboard.press('Control+End');
await page.keyboard.insertText('\n  | member(X1, [X1|_1]).\n  | {X |->');
await page.waitForSelector('.sld-problem', { timeout: 15000 }).catch(() => {});
ok(((await page.locator('.sld-problem').textContent().catch(() => '')) ?? '').startsWith('Syntaxfehler im Baum'), 'syntax error: said above the picture');
ok((await page.locator('.sld-panel .cm-problem-line-error').count()) === 1, 'syntax error: its line marked in the editor');
ok((await page.locator('.sld-stale').count()) === 1 && (await nodes()) === 1, 'syntax error: the last tree stays, marked');
ok((await page.locator('.dock-sld [role=tab] .count.bad').count()) === 1, 'syntax error: the tree tab says so');

// The right tree: it is correct.
await setCode(solution);
ok(await waitNodes(8), 'typed solution: drawn');
ok((await page.locator('.sld-problem').count()) === 0, 'typed solution: no syntax error');
let head = await check(/richtig|Fehler/);
ok(head === 'Der Baum ist richtig.', `check of the solution: "${head}"`);
ok((await page.locator('.dock-sld [role=tab][aria-selected=true]').textContent()).startsWith('Prüfung'), 'check: the dock shows it');
ok((await page.locator('.dock-sld [role=tab] .count.good').count()) === 1, 'check: the tab counts no errors');

// A wrong substitution: every problem found, listed, marked in the editor and in the picture.
await setCode(solution.replace('| {Y |-> 3}', '| {Y |-> 4}'));
head = await check(/Fehler/);
ok(head === '2 Fehler.', `wrong substitution: "${head}"`);
const found = await page.locator('.sld-finding').allTextContents();
ok(found.length === 2 && found[0].includes('E015') && found.some((f) => f.includes('E050')), `findings: ${found.map((f) => f.slice(0, 40)).join(' / ')}`);
ok(found.every((f) => /Baum \d+:\d+/.test(f)), 'findings: where each is');
ok((await page.locator('.sld-english').count()) === 1, 'findings: the note that sldcheck speaks English');
ok((await page.locator('.sld-panel .cm-problem-line-error').count()) === 2, 'findings: both lines marked in the editor');
ok((await page.locator('.dock-sld [role=tab] .count.bad').textContent()) === '2', 'findings: the tab counts 2');
await page.locator('.sld-finding button').first().click();
const lineE015 = Number((found[0].match(/Baum (\d+):/) ?? [])[1]);
ok((await cursorLine()) === lineE015, `a click on a finding goes to its line (${await cursorLine()} = ${lineE015})`);
await page.click('.dock-sld [role=tab]:has-text("Baum")');
await page.waitForSelector('.sld-view [data-node]');
const marked = await page.evaluate(() => [...document.querySelectorAll('.sld-view path, .sld-view rect')].filter((e) => e.style.stroke === 'var(--bad)').length);
ok(marked >= 2, `picture: the problems are marked red (${marked})`);
await shot('ch17-sld-findings');

// Picture to text: a click on a node goes to its line; pointing at one lights its line up.
const node = page.locator('.sld-view [data-node]').nth(2);
const nodeLine = Number(await node.getAttribute('data-line'));
await node.hover();
ok((await page.locator('.sld-panel .cm-hover-line').count()) === 1, 'pointing at a node lights up its line');
await node.click();
ok((await cursorLine()) === nodeLine, `a click on a node goes to its line (${await cursorLine()} = ${nodeLine})`);
// Text to picture: the node at the cursor is marked.
const active = await page.evaluate(() => [...document.querySelectorAll('.sld-view [data-node] rect')].filter((e) => e.style.stroke === 'var(--accent)').length);
ok(active >= 1, 'the node at the cursor is marked');

// Edited since the check: said, and the marks are gone.
await page.click(editor);
await page.keyboard.press('Control+End');
await page.keyboard.insertText(' ');
await page.click('.dock-sld [role=tab]:has-text("Prüfung")');
ok((await page.locator('.sld-findings .report-note:has-text("Seitdem geändert")').count()) === 1, 'edited since: said');
ok((await page.locator('.sld-panel .cm-problem-line-error').count()) === 0, 'edited since: no marks in the editor');

// The tools on the picture.
await page.click('.dock-sld [role=tab]:has-text("Baum")');
await page.waitForSelector('.sld-tools');
const before = await page.locator('.sld-view svg > g').getAttribute('transform');
await page.click('.sld-tools button[aria-label="Vergrößern"]');
ok((await page.locator('.sld-view svg > g').getAttribute('transform')) !== before, 'zoom in: the picture grows');
const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('.sld-tools button[aria-label="Als SVG speichern"]')]);
ok(download?.suggestedFilename() === 'sld-tree.svg', 'save as SVG: a file');

// The program, read-only.
await page.click('.sld-panel .tabs [role=tab]:has-text("member.pl")');
const prog = await page.evaluate((v) => eval(v).state.doc.toString(), view('.code-panel > .editor .cm-content'));
ok(prog.includes('member(X, [_|T]) :- member(X, T).'), 'program tab: member.pl');
ok((await page.locator('.code-panel > .editor-readonly').count()) === 1, 'program tab: read-only');
await page.click('.sld-panel .tabs [role=tab]:has-text("member.sld")');

// Saved: the tree is there after a reload.
await page.waitForTimeout(800);
await page.reload();
await page.waitForSelector('.sld-panel');
const kept = await page.evaluate((v) => eval(v).state.doc.toString(), view(editor));
ok(kept.includes('{Y |-> 4}'), 'reload: the tree is kept');

// Dark theme.
await page.emulateMedia({ colorScheme: 'dark' });
await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
await page.waitForTimeout(300);
await shot('ch17-sld-dark');

ok(foreign.length === 0, `no foreign requests${foreign.length ? ': ' + foreign.slice(0, 3).join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
