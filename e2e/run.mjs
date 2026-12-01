// End-to-end check in a real Chromium: install/setup, offline cold start, two "phones" syncing, offline payments on both.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = 4173, BASE = `http://localhost:${PORT}/`;
const srv = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const results = [];
const ok = (name, cond, extra = '') => { results.push([cond, name, extra]); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };

async function waitServer() { for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 250)); } throw new Error('server did not start'); }

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  await waitServer();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, acceptDownloads: true });
  const a = await ctx.newPage();
  const errors = [];
  a.on('pageerror', (e) => errors.push(String(e)));
  await a.goto(BASE);

  // ---- P01/P02-ish: fresh install shows setup, creates the book with a recovery code
  const PASS = 'blue tiger mango river 2026';
  await a.getByRole('button', { name: 'Create new books' }).click();
  const pws = a.locator('input[type=password]');
  await pws.nth(0).fill('short');
  ok('weak passphrase is rejected (button disabled + hint)', (await a.getByRole('button', { name: 'Create my books' }).isDisabled()) && await a.getByText('at least 12').first().isVisible());
  await pws.nth(0).fill(PASS); await pws.nth(1).fill(PASS + 'x');
  ok('mismatched confirmation blocks creation', await a.getByRole('button', { name: 'Create my books' }).isDisabled());
  await pws.nth(1).fill(PASS);
  await a.getByRole('button', { name: 'Create my books' }).click();
  await a.getByText('Nothing here yet').waitFor();
  await a.screenshot({ path: 'shots/01-empty-home.png' });

  // ---- sample data and a real calculation
  await a.getByText('Load sample records').click();
  await a.getByText('Ramesh Jewellers').first().waitFor();
  await a.screenshot({ path: 'shots/02-home.png' });
  await a.goto(BASE + '#/parties');
  await a.getByText('Ramesh Jewellers').click();
  await a.getByText('Gold chain 22K').click();
  await a.getByText('Order total').waitFor();
  const body = await a.locator('table.calc').innerText();
  ok('order total is exact (₹3,26,812.50)', body.includes('₹3,26,812.50'), '');
  ok('balance is exact (₹1,76,812.50)', body.includes('₹1,76,812.50'));
  await a.screenshot({ path: 'shots/03-order.png', fullPage: true });
  const orderHash = new URL(a.url()).hash;

  // ---- P04: offline cold start (service worker must be controlling the page)
  await a.evaluate(async () => { await navigator.serviceWorker.ready; });
  await a.reload(); await a.getByText('Gold chain 22K').first().waitFor();
  const controlled = await a.evaluate(() => !!navigator.serviceWorker.controller);
  ok('service worker controls the page', controlled);
  await ctx.setOffline(true);
  const off = await ctx.newPage();
  await off.goto(BASE + '#/parties');
  await off.getByText('Ramesh Jewellers').waitFor({ timeout: 8000 }).then(() => ok('P04 cold start offline shows local data', true)).catch(() => ok('P04 cold start offline shows local data', false));
  await off.screenshot({ path: 'shots/04-offline-cold-start.png' });
  await off.close();
  await ctx.setOffline(false);

  // ---- device C: wrong passphrase refused (typed fallback)
  const c = await ctx.newPage();
  await c.goto(BASE + '?device=C');
  await c.getByRole('button', { name: 'Type passphrase' }).click();
  await c.locator('input[type=password]').fill('definitely not the passphrase');
  await c.getByRole('button', { name: 'Connect', exact: true }).click();
  ok('wrong passphrase is refused on a new phone', await c.getByText('does not match this book').waitFor({ timeout: 8000 }).then(() => true, () => false));
  await c.getByRole('button', { name: 'Back' }).click();
  await c.getByRole('button', { name: 'Type passphrase' }).click();
  await c.locator('input[type=password]').fill(PASS);
  await c.getByRole('button', { name: 'Connect', exact: true }).click();
  ok('typed passphrase connects a new phone', await c.getByText('Ramesh Jewellers').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await c.close();

  // ---- second phone B joins by SCANNING the QR shown on A (camera is stubbed with a canvas that draws A's QR)
  const b = await ctx.newPage();
  b.on('pageerror', (e) => errors.push('B: ' + String(e)));
  await b.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 640; const x = cv.getContext('2d');
      const img = new Image(); let cur = '';
      setInterval(() => { x.fillStyle = '#fff'; x.fillRect(0, 0, 640, 640); if (window.__QR && window.__QR !== cur) { cur = window.__QR; img.src = cur; } if (img.complete && img.naturalWidth) x.drawImage(img, 20, 20, 600, 600); }, 80);
      return cv.captureStream(15);
    };
  });
  await b.goto(BASE + '?device=B');
  await b.getByRole('button', { name: 'Scan from first phone' }).click();
  await a.bringToFront();
  await a.goto(BASE + '#/settings');
  await a.getByRole('button', { name: 'Add another phone (show QR)' }).click();
  await a.locator('.sheet input[type=password]').fill('wrong passphrase here');
  await a.getByRole('button', { name: 'Show QR code' }).click();
  ok('phone A refuses to show the QR for a wrong passphrase', await a.getByText('does not match this book').waitFor({ timeout: 8000 }).then(() => true, () => false));
  await a.locator('.sheet input[type=password]').fill(PASS);
  await a.getByRole('button', { name: 'Show QR code' }).click();
  const qrSrc = await a.locator('img[alt="Pairing QR code"]').getAttribute('src', { timeout: 8000 });
  ok('QR code is displayed on phone A', !!qrSrc && qrSrc.startsWith('data:image/png'));
  await a.screenshot({ path: 'shots/qr-shown.png' });
  await b.bringToFront();
  await b.evaluate((src) => { window.__QR = src; }, qrSrc);
  ok('phone B scanned the QR, joined and shows the books', await b.getByText('Ramesh Jewellers').first().waitFor({ timeout: 20000 }).then(() => true, () => false));
  await a.bringToFront();
  await a.getByRole('button', { name: 'Close' }).click(); // the QR sheet auto-hides when the page is backgrounded; close if still open
  await a.locator('.sheet-bg').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});

  // ---- S03 in the UI: both phones offline, each records a payment on the same order
  const setSim = async (p, on) => { await p.goto(p.url().split('#')[0] + '#/settings'); const cb = p.getByLabel('Pretend there is no internet'); if ((await cb.isChecked()) !== on) await cb.click(); };
  const pay = async (p, amount) => {
    await p.goto(p.url().split('#')[0] + orderHash);
    await p.getByRole('button', { name: /Add payment/ }).click();
    await p.locator('label:has-text("Amount received") + input').fill(amount);
    await p.getByRole('button', { name: 'Save payment' }).click();
    await p.getByText('Payment saved on this phone').waitFor();
  };
  await setSim(a, true); await setSim(b, true);
  await pay(a, '15000'); await pay(b, '5000');
  await a.goto(BASE + '#/settings'); 
  const pill = await a.locator('.pill').first().innerText().catch(() => '?');
  ok('phone A honestly shows offline + waiting', /\d+ waiting/.test(pill), JSON.stringify(pill));
  await a.screenshot({ path: 'shots/05-offline-pending.png' });
  await setSim(a, false); await setSim(b, false);
  for (const p of [a, b, a]) { await p.goto(p.url().split('#')[0] + '#/settings'); await p.getByRole('button', { name: 'Sync now' }).click(); await p.waitForTimeout(700); }
  for (const [name, p] of [['A', a], ['B', b]]) {
    await p.goto(p.url().split('#')[0] + orderHash);
    await p.getByText('Order total').waitFor();
    const t = await p.locator('table.calc').innerText();
    // 15,000,000 + 15,000 + 5,000 rupees: paid = 1,50,000 + 15,000 + 5,000 = ₹1,70,000.00
    ok(`phone ${name}: both offline payments present, paid = ₹1,70,000.00`, t.includes('₹1,70,000.00'));
  }
  await b.screenshot({ path: 'shots/06-converged.png', fullPage: true });

  // ---- backup file export contains no plaintext
  await a.bringToFront(); await a.goto(BASE + '#/settings');
  const [dl] = await Promise.all([a.waitForEvent('download'), a.getByRole('button', { name: 'Make backup file' }).click()]);
  const fs = await import('node:fs');
  const path = await dl.path();
  const text = fs.readFileSync(path, 'utf8');
  ok('backup downloaded, ciphertext only (no names)', !text.includes('Ramesh') && text.includes('gold-ledger-backup'), `${text.length} bytes`);
  await a.getByText('Is the file saved?').waitFor();
  await a.screenshot({ path: 'shots/07-backup-confirm.png' });

  ok('no uncaught page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  console.error('E2E ERROR', e);
  results.push([false, 'e2e crashed', String(e)]);
} finally {
  await browser.close();
  srv.kill();
}
const failed = results.filter((r) => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
