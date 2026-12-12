// Offline use of a built chapter 01 in headless Chromium: the service worker caches the app and, once Haskell has
// started, the runtime; then the workbook works without a network, tests and REPL included. Progress is saved to a
// file and loaded back. A new build shows the update notice.
// Usage: node test/e2e-offline.mjs <dist-dir> [screenshot-dir, default .runtime/screenshots]
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { serve } from './serve.mjs';
const { chromium } = await import('playwright').catch(() => createRequire('/home/melf/Desktop/wb/workbook/package.json')('playwright'));

const [dist, shots = new URL('../.runtime/screenshots', import.meta.url).pathname] = process.argv.slice(2);
const srv = await serve(dist);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fails = 0;
const ok = (cond, label) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) fails++; };
const home = `${srv.url}/index.html`;

// First visit: the app is cached.
await page.goto(home);
await page.waitForSelector('.progress-offline:has-text("ohne Internetverbindung")', { timeout: 30000 });
ok(await page.locator('.progress-offline:has-text("sobald es hier einmal gestartet ist")').count() === 1, 'app cached, Haskell not yet');
ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'the page is controlled by the service worker');

// Haskell starts (first visit: on run), then its files are kept.
await page.goto(`${home}#/item/binary-exponentiation`);
await page.waitForSelector('.code-panel .cm-content');
await page.click('button.run');
await page.waitForSelector('.test-report', { timeout: 120000 });
await page.goto(home);
await page.waitForSelector('.progress-offline:has-text("Haskell funktioniert auch offline")', { timeout: 60000 });
ok(true, 'Haskell runtime cached after its first start');

// Some work, saved to a file.
await page.goto(`${home}#/item/let-evaluation`);
await page.waitForSelector('textarea');
await page.fill('textarea', 'Gesichert.');
await page.waitForTimeout(500);
await page.goto(home);
await page.waitForSelector('.progress');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("In Datei sichern")')]);
const saved = `${shots}/progress.json`;
await download.saveAs(saved);
const backup = JSON.parse(readFileSync(saved, 'utf8'));
ok(/-fortschritt-\d{4}-\d\d-\d\d\.json$/.test(download.suggestedFilename()), `file name ${download.suggestedFilename()}`);
ok(backup.format === 'workbook-progress' && backup.items['let-evaluation']?.answer === 'Gesichert.', 'the file holds the answer');

// Offline: reload, open an exercise, run its tests, use the REPL.
await context.setOffline(true);
await page.reload();
await page.waitForSelector('.home-chapters a');
ok(true, 'the workbook opens offline');
await page.goto(`${home}#/item/let-evaluation`);
await page.waitForSelector('textarea');
await page.fill('textarea', 'Überschrieben.');
await page.waitForTimeout(500);
await page.goto(`${home}#/item/binary-exponentiation`);
await page.waitForSelector('.code-panel .cm-content');
await page.click('button.run');
await page.waitForSelector('.test-report', { timeout: 120000 });
ok(await page.locator('.dock-tabs .count').count() === 1, `tests run offline: ${await page.locator('.dock-tabs .count').textContent()}`);
await page.click('.dock-tabs button:has-text("REPL")');
await page.waitForSelector('.load-dot.ok', { timeout: 60000 });
await page.fill('.repl input', '1 + 2');
await page.press('.repl input', 'Enter');
await page.waitForSelector('pre.repl-out:has-text("3")', { timeout: 30000 });
ok(true, 'REPL works offline');
await page.screenshot({ path: `${shots}/offline-exercise.png` });

// Load the file back (still offline): the earlier answer returns.
await page.goto(home);
await page.waitForSelector('.progress');
page.once('dialog', (d) => d.accept());
await page.setInputFiles('.progress input[type=file]', saved);
await page.waitForSelector('.progress-message:has-text("Fortschritt geladen")');
await page.goto(`${home}#/item/let-evaluation`);
await page.waitForSelector('textarea');
ok(await page.inputValue('textarea') === 'Gesichert.', 'loading the file restores the answer');
await page.reload();
await page.waitForSelector('textarea');
ok(await page.inputValue('textarea') === 'Gesichert.', 'the restored answer survives a reload');

// A file that is not a backup is refused.
await page.goto(home);
await page.waitForSelector('.progress');
await page.setInputFiles('.progress input[type=file]', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
await page.waitForSelector('.progress-message.bad');
ok(true, 'a foreign file is refused');
await page.screenshot({ path: `${shots}/offline-home.png`, fullPage: true });

// A new build: the notice appears, Reload switches to it.
await context.setOffline(false);
const sw = `${dist}/sw.js`;
const original = readFileSync(sw, 'utf8');
try {
  writeFileSync(sw, original.replace(/"app":\{"hash":"([0-9a-f]+)"/, '"app":{"hash":"$1-next"'));
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await page.waitForSelector('.update-notice', { timeout: 30000 });
  await page.screenshot({ path: `${shots}/update-notice.png` });
  await Promise.all([page.waitForEvent('load'), page.click('.update-notice button')]);
  await page.waitForSelector('.progress');
  const keys = await page.evaluate(() => caches.keys());
  ok(keys.some((k) => k.endsWith('-next')) && keys.filter((k) => k.includes(':app:')).length === 1, 'update: one app cache, the new one');
  ok(keys.filter((k) => k.includes(':runtime-haskell:')).length === 1, 'update: the Haskell cache is kept');
  ok(await page.locator('.update-notice').count() === 0, 'update: notice gone after the reload');
} finally {
  writeFileSync(sw, original);
}

ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
