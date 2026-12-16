// The equational proofs of chapter 13 (`.eq` exercises), in headless Chromium: the starter shows nothing yet, the
// reference proof shows every law, and a wrong reason is listed and marked at its line.
// Usage: node test/e2e-eq.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
import { readFileSync } from 'node:fs';
import { serve } from './serve.mjs';
import { chromium } from 'playwright';

const [dist, shots = new URL('../.runtime/screenshots', import.meta.url).pathname] = process.argv.slice(2);
const srv = await serve(dist);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fails = 0;
const ok = (cond, label) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) fails++; };
const editor = '.code-panel > .editor .cm-content';
const setCode = async (s) => {
  await page.click(editor);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(s);
};
const check = async (expect) => {
  await page.click('button:has-text("Beweis prüfen")');
  await page.waitForFunction((e) => !document.querySelector('.stale') && document.querySelector('.report-head')?.textContent.match(e), expect, { timeout: 30000 }).catch(() => {});
  return (await page.locator('.report-head').textContent().catch(() => '')) ?? '';
};
const items = JSON.parse(readFileSync(`${dist}/data/chapters/13-functors-monads.json`, 'utf8')).items;
for (const it of items.filter((i) => i.code?.language === 'eq')) {
  const { path, solution } = it.code.files[0];
  await page.goto(`${srv.url}/index.html#/item/${it.id}`);
  await page.waitForSelector(`.eq-panel .tabs :text("${path}")`);
  ok((await page.locator('.eq-panel .tabs [role=tab]').allTextContents()).join('|') === `${path}|${it.code.support[0].path}`, `${it.id}: the proof and its theory`);
  let head = await check(/gezeigt/);
  ok(head.startsWith('0 von') && (await page.locator('.eq-finding').count()) === 0, `${it.id} starter: "${head}"`);
  await setCode(solution);
  head = await check(/^Alle/);
  ok(head === 'Alle Gesetze sind gezeigt.', `${it.id} solution: "${head}"`);
  // The last reason of the first chain, made wrong.
  const lines = solution.split('\n');
  const at = lines.findIndex((l) => l.startsWith('= ') && l.includes('--'));
  await setCode(lines.map((l, i) => (i === at ? l.replace(/--.*/, '-- pure') : l)).join('\n'));
  head = await check(/von/);
  ok(/^\d von \d Gesetzen gezeigt\.$/.test(head), `${it.id} wrong reason: "${head}"`);
  const said = (await page.locator('.eq-finding').allInnerTexts()).join('|').replace(/\s+/g, ' ');
  ok(said.includes(`Zeile ${at + 1}`) && said.includes('it would be'), `${it.id} wrong reason: ${said}`);
  ok((await page.locator('.cm-problem-line-error').count()) === 1, `${it.id}: its line is marked`);
  await page.screenshot({ path: `${shots}/eq-${it.id}.png` });
  await page.click('button:has-text("Lösungsvorschlag zeigen")');
  ok((await page.locator('.solution .solution-text').count()) === 1 && (await page.locator('.solution .cm-content').count()) === 1, `${it.id}: the write-up and the proof are shown`);
  await page.screenshot({ path: `${shots}/eq-${it.id}-solution.png` });
}
ok(errors.length === 0, `no errors on the pages ${errors.join('; ')}`);
await browser.close();
srv.close?.();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
