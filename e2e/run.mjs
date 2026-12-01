// End-to-end check in a real Chromium: install/setup, offline cold start, two "phones" syncing, offline payments on both.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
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
  await a.goto(BASE + '?demo=1');

  // ---- Fresh setup: one password and a saved emergency recovery key.
  const PASS = 'blue tiger mango river 2026';
  await a.locator('input[type=password]').fill('short');
  await a.getByRole('button', { name: 'Sign in', exact: true }).click();
  await a.getByRole('button', { name: 'Create my books' }).waitFor();
  ok('weak password cannot create books', await a.getByRole('button', { name: 'Create my books' }).isDisabled());
  await a.getByRole('button', { name: 'Back', exact: true }).click();
  await a.locator('input[type=password]').fill(PASS);
  await a.getByRole('button', { name: 'Sign in', exact: true }).click();
  await a.getByRole('button', { name: 'Create my books' }).waitFor();
  const recovery = await a.locator('.card code').innerText();
  ok('recovery key generated', /^[0-9A-F-]{71}$/.test(recovery));
  ok('creation requires a recovery key download', await a.getByRole('button', { name: 'Create my books' }).isDisabled());
  ok('no recovery key re-entry or checkbox', (await a.locator('.card').filter({ has: a.getByRole('heading', { name: 'Save your emergency recovery key' }) }).locator('input').count()) === 0);
  const [keyDownload] = await Promise.all([a.waitForEvent('download'), a.getByRole('button', { name: 'Download recovery key', exact: true }).click()]);
  ok('download has correct filename and key', keyDownload.suggestedFilename() === 'gold-ledger-recovery.txt' && (await readFile(await keyDownload.path(), 'utf8')).includes(recovery));
  ok('creation enabled after download without re-entry', await a.getByRole('button', { name: 'Create my books' }).isEnabled());
  await a.getByRole('button', { name: 'Create my books' }).click();
  await a.getByText('Nothing here yet').waitFor();
  await a.screenshot({ path: 'shots/01-empty-home.png' });

  // ---- sample data and a real calculation
  await a.getByText('Load sample records').click();
  await a.getByText('Ramesh Jewellers').first().waitFor();
  await a.screenshot({ path: 'shots/02-home.png' });
  await a.goto(BASE + '?demo=1#/parties');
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
  await off.goto(BASE + '?demo=1#/parties');
  await off.getByText('Ramesh Jewellers').waitFor({ timeout: 8000 }).then(() => ok('P04 cold start offline shows local data', true)).catch(() => ok('P04 cold start offline shows local data', false));
  await off.screenshot({ path: 'shots/04-offline-cold-start.png' });
  await off.close();
  await ctx.setOffline(false);

  // ---- Device C: the same login password is the only remembered secret.
  const c = await ctx.newPage();
  await c.goto(BASE + '?demo=1&device=C');
  await c.locator('input[type=password]').fill('definitely not the password');
  await c.getByRole('button', { name: 'Sign in', exact: true }).click();
  ok('wrong password is refused on a new phone', await c.getByText('does not match this book').waitFor({ timeout: 8000 }).then(() => true, () => false));
  await c.getByRole('button', { name: 'Back', exact: true }).click();
  await c.locator('input[type=password]').fill(PASS);
  await c.getByRole('button', { name: 'Sign in', exact: true }).click();
  ok('one password connects a new phone', await c.getByText('Ramesh Jewellers').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await c.close();

  // ---- Second phone B signs in using the same password.
  const b = await ctx.newPage();
  b.on('pageerror', (e) => errors.push('B: ' + String(e)));
  await b.goto(BASE + '?demo=1&device=B');
  ok('no QR sign-in control', await b.getByRole('button', { name: /scan|QR/i }).count() === 0);
  await b.locator('input[type=password]').fill(PASS);
  await b.getByRole('button', { name: 'Sign in', exact: true }).click();
  ok('phone B joins and shows the books', await b.getByText('Ramesh Jewellers').first().waitFor({ timeout: 20000 }).then(() => true, () => false));
  await a.goto(BASE + '?demo=1#/settings');
  ok('no QR export control in Settings', await a.getByRole('button', { name: /scan|QR|add another phone/i }).count() === 0);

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
  await a.goto(BASE + '?demo=1#/settings'); 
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
  await a.bringToFront(); await a.goto(BASE + '?demo=1#/settings');
  const [dl] = await Promise.all([a.waitForEvent('download'), a.getByRole('button', { name: 'Make backup file' }).click()]);
  const fs = await import('node:fs');
  const path = await dl.path();
  const text = fs.readFileSync(path, 'utf8');
  ok('backup downloaded, ciphertext only (no names)', !text.includes('Ramesh') && text.includes('gold-ledger-backup'), `${text.length} bytes`);
  await a.getByText(/Last file made.*download requested/).waitFor();
  ok('no redundant backup confirmation', await a.getByRole('dialog', { name: 'Is the file saved?' }).count() === 0);
  await a.screenshot({ path: 'shots/07-backup-downloaded.png' });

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
