// End-to-end check of chapter 06's widgets (built together with 01–03) in headless Chromium: every widget comes to
// life, the fold widgets show the results the build computed, and the interactive ones can be worked through.
// Usage: node test/e2e-ch06.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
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
const open = async (id) => {
  await page.goto(`${srv.url}/index.html#/item/${id}`);
  await page.waitForSelector('.item-body .text');
  await page.waitForSelector('.w-frame');
};
/** The n-th widget of a kind on the page (top level or nested), as a locator. */
const widget = (kind, n = 0) => page.locator(`[data-widget="${kind}"]`).nth(n);
const text = async (loc) => ((await loc.innerText()) ?? '').replace(/\s+/g, ' ').trim();
const mounted = () => page.evaluate(() => [...document.querySelectorAll('[data-widget]')].map((e) => [e.dataset.widget, !!e.querySelector('.w-frame, .w-practice')]));

await page.goto(`${srv.url}/index.html`);
await page.waitForSelector('.home-chapters');
ok((await page.locator('.home-chapters a[href$="06-higher-order-functions"]').count()) === 1, 'home: chapter 06 linked');

// ── Falten ohne Rekursion ──
await open('falten-ohne-rekursion');
let m = await mounted();
ok(m.length === 14 && m.every(([, on]) => on), `falten-ohne-rekursion: all ${m.length} widgets mounted (${m.filter(([, on]) => !on).map(([k]) => k).join(', ') || 'none static'})`);

// steps: forward shows the next step.
const steps = widget('steps');
const before = await text(steps.locator('.w-settle:not([hidden])'));
await steps.locator('button[aria-label="Weiter"]').click();
const after = await text(steps.locator('.w-settle:not([hidden])'));
ok(before !== after && (await text(steps.locator('.w-pager'))).startsWith('Schritt 2 von 4'), 'steps: forward shows step 2');

// fold-explorer: results from the build, for every choice.
const ex = widget('fold-explorer');
const result = () => text(ex.locator('.w-explorer-result .w-big'));
ok((await result()) === '4', `fold-explorer: Just 3, x + 1 → ${await result()}`);
await ex.locator('.w-choice').nth(0).locator('button', { hasText: 'Just 8' }).click();
ok((await result()) === '9', `fold-explorer: Just 8 → ${await result()}`);
await ex.locator('.w-choice').nth(3).locator('button', { hasText: 'x * 2' }).click();
ok((await result()) === '16', `fold-explorer: x * 2 → ${await result()}`);
await ex.locator('.w-choice').nth(0).locator('button', { hasText: 'Nothing' }).click();
ok((await result()) === '0', `fold-explorer: Nothing → ${await result()}`);
await ex.locator('.w-choice').nth(1).locator('button', { hasText: 'String' }).click();
await ex.locator('.w-choice').nth(0).locator('button', { hasText: 'Just 8' }).click();
ok((await result()) === '"8"', `fold-explorer: String, show x → ${await result()}`);
ok((await ex.locator('.w-arrow').count()) === 2, 'fold-explorer: two arrows');

// quiz: a wrong answer is marked and explained, "Antwort zeigen" gives the right one.
const quiz = widget('quiz');
const answers = quiz.locator('.w-answer');
await answers.nth(0).click();
ok((await answers.nth(0).getAttribute('class')).includes('wrong'), 'quiz: wrong answer marked');
ok((await quiz.locator('.w-feedback').count()) === 1, 'quiz: feedback shown');
await quiz.locator('button', { hasText: 'Antwort zeigen' }).click();
ok((await quiz.locator('.w-answer.right').count()) === 1 && (await quiz.locator('button', { hasText: 'Antwort zeigen' }).count()) === 0, 'quiz: answer shown, button gone');

// fold-signature (Either): place pieces by clicking, get told off for a wrong one, let it do the rest.
const sig = widget('fold-signature', 1);
const forward = sig.locator('.w-stepbar button[aria-label="Weiter"]');
ok(await forward.isDisabled(), 'fold-signature: step 2 locked until step 1 is done');
await sig.locator('.w-piece', { hasText: /^a$/ }).click();
await sig.locator('button[aria-label="Left: Feld 1"]').click();
ok((await sig.locator('.w-slot-built').count()) === 1, 'fold-signature: a piece placed by clicking');
await sig.locator('.w-piece', { hasText: /^b$/ }).click();
await sig.locator('button[aria-label="Left: baut"]').click();
ok((await text(sig.locator('.w-hint'))).includes('Ganz rechts steht, was Left baut'), `fold-signature: wrong piece explained (${await text(sig.locator('.w-hint'))})`);
await sig.locator('button[aria-label="Für mich bauen"]').click();
ok(!(await forward.isDisabled()), 'fold-signature: built for me, step 2 open');
await forward.click();
await sig.locator('.w-token', { hasText: /^a$/ }).click();
ok((await text(sig.locator('.w-hint'))).includes('bleibt stehen'), 'fold-signature: a field stays');
const selves = sig.locator('.w-token-live', { hasText: 'Either a b' });
while (await selves.count()) await selves.first().click();
ok((await sig.locator('.w-token-r').count()) === 2 && !(await forward.isDisabled()), 'fold-signature: both results replaced by r');
await forward.click();
await sig.locator('.w-piece', { hasText: /^r$/ }).click();
await sig.locator('button[aria-label="Left"]').click();
ok((await text(sig.locator('.w-hint'))).includes('gehört zu Left'), 'fold-signature: wrong slot explained');
await sig.locator('button[aria-label="Signatur zeigen"]').click();
ok((await text(sig.locator('.w-instruction'))).startsWith('Fertig'), 'fold-signature: signature complete');
await page.waitForTimeout(700);
ok((await sig.locator('.w-arrow').count()) === 2, 'fold-signature: an arrow from each constructor to its parameter');
await sig.screenshot({ path: `${shots}/ch06-fold-signature.png` });

// tabs with fold-tree inside: the identity on Either.
const tabs = widget('tabs');
await tabs.locator('.w-tabs button', { hasText: 'Either a b' }).click();
const tree = tabs.locator('[data-widget="fold-tree"]').nth(1);
await tree.locator('.w-choice button', { hasText: 'Funktionen einsetzen' }).click();
ok((await text(tree.locator('.w-caption').nth(1))).endsWith('= Left 3'), `fold-tree: identity gives ${await text(tree.locator('.w-caption').nth(1))}`);

// recipe: the example follows the choice.
const recipe = widget('recipe');
await recipe.locator('.w-choice button', { hasText: 'Either a b' }).click();
ok((await text(recipe.locator('.w-recipe-code').first())).includes('Left'), 'recipe: Either example shown');

// practice: the exercise, with its status, as a link.
const practice = widget('practice');
ok((await practice.locator('a[href="#/item/fold-maybe-either"] .ring').count()) === 1, 'practice: link with status');
await shot('ch06-falten-ohne-rekursion');

// ── Falten mit Rekursion ──
await open('falten-mit-rekursion');
m = await mounted();
ok(m.length === 15 && m.every(([, on]) => on), `falten-mit-rekursion: all ${m.length} widgets mounted`);

// fold-steps on a list: guess, then it plays to the end.
const fs = widget('fold-steps');
const guesses = fs.locator('.w-predict .w-answer');
await guesses.filter({ hasText: /^2$/ }).click();
ok((await guesses.filter({ hasText: /^2$/ }).getAttribute('class')).includes('wrong'), 'fold-steps: wrong guess marked');
await guesses.filter({ hasText: /^10$/ }).click();
await page.waitForFunction(() => document.querySelector('[data-widget="fold-steps"] .w-explain')?.textContent?.startsWith('Fertig'), null, { timeout: 15000 }).catch(() => {});
const said = await text(fs.locator('.w-explain'));
ok(said.includes('Fertig') && said.includes('= 10'), `fold-steps: plays to the end (${said})`);

// fold-steps on a tree: simplifying first, then the node names.
const fs2 = widget('fold-steps', 1);
await fs2.locator('.w-choice button', { hasText: 'Knotennamen' }).click();
const fwd = fs2.locator('.w-stepbar button[aria-label="Weiter"]');
while (await fwd.count()) await fwd.click();
const end = await text(fs2.locator('.w-explain'));
ok(end.includes('["x","y"]'), `fold-steps: node names → ${end}`);
await page.waitForTimeout(800);
await fs2.screenshot({ path: `${shots}/ch06-fold-steps.png` });

// "Erstes Element" never needs the rest of the list: drawn faint, and the last step says so.
await fs.locator('.w-choice button', { hasText: 'Erstes Element' }).click();
const fwd1 = fs.locator('.w-stepbar button[aria-label="Weiter"]');
while (await fwd1.count()) await fwd1.click();
ok((await text(fs.locator('.w-explain'))).includes('= 3'), `fold-steps: first element → ${await text(fs.locator('.w-explain'))}`);
ok((await fs.locator('.w-node-dim').count()) > 0 && (await fs.locator('text=Die blassen Teile').count()) === 1, 'fold-steps: unneeded parts faint, and said so');

// compare: the chosen pair lights up on both sides, with a line between.
const cmp = widget('compare');
await cmp.locator('.w-choice button', { hasText: 'Der rekursive Aufruf' }).click();
const lit = await cmp.locator('.w-mark.on').allInnerTexts();
ok(lit.join('|').includes('length xs') && lit.join('|').includes('y'), `compare: marks lit (${lit.join(' | ')})`);
ok((await cmp.locator('.w-arrow').count()) === 1, 'compare: a line between');
ok(!(await text(cmp)).includes('[['), 'compare: no raw marks');

// fold-tree on Tree: compute node by node.
const t2 = widget('tabs');
await t2.locator('.w-tabs button', { hasText: 'Tree a b' }).click();
const ft = t2.locator('[data-widget="fold-tree"]').nth(1);
await ft.locator('.w-choice button', { hasText: 'Funktionen einsetzen' }).click();
ok((await text(ft.locator('.w-explain'))).includes('Identität'), 'fold-tree: Tree identity explained');
await shot('ch06-falten-mit-rekursion');

// ── Akkumulatoren ──
await open('akkumulatoren-foldl');
m = await mounted();
ok(m.length === 7 && m.every(([, on]) => on), `akkumulatoren-foldl: all ${m.length} widgets mounted`);
ok((await widget('expr-trees').locator('svg.w-tree').count()) === 2, 'expr-trees: two trees');
ok((await widget('expr-trees').locator('.w-node.w-k3').count()) === 6, 'expr-trees: f coloured');

// English: the widgets' words follow the language.
await page.click('.rail-lang');
ok((await page.locator('button:has-text("Show answer")').count()) > 0, 'widgets switch to English');
await page.click('.rail-lang');

// Dark mode: a fold tree is readable.
await page.emulateMedia({ colorScheme: 'dark' });
await open('falten-mit-rekursion');
await shot('ch06-dark');
await page.emulateMedia({ colorScheme: 'light' });

ok(foreign.length === 0, `nothing fetched from another origin${foreign.length ? ': ' + foreign.join(', ') : ''}`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
