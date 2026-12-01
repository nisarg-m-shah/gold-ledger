import { describe, expect, it } from 'vitest';
import { baseOrder, firstDevice, secondDevice } from './helpers';
import { ValidationError } from '../src/application/ledger';
import { checkPassphrase, decodePairing, decryptEvent, encodePairing, encryptEvent, IntegrityError, PBKDF2_ITERATIONS, unwrapDek, wrapDek, WrongPassphraseError, importDek, randomBytes } from '../src/infrastructure/crypto/crypto';
import type { LedgerEvent } from '../src/domain/types';
import { projectBook } from '../src/domain/project';
import { exportBackup, importBackup, BackupError } from '../src/infrastructure/backup/backup';
import { joinWithPairing, joinWithPassphrase, loadSession, makePairingPayload } from '../src/application/book';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { GoldDb } from '../src/infrastructure/local/db';

async function seed(d: Awaited<ReturnType<typeof firstDevice>>['device']) {
  const party = await d.ledger.createParty({ name: 'Ramesh Jewellers', role: 'customer' });
  const order = await d.ledger.createOrder(baseOrder(party));
  return { party, order };
}
const cashPay = (orderId: string, amountPaise: number) => ({ orderId, payDate: '2026-11-02', mode: 'cash' as const, amountPaise, grossMg: null, purityPermille: null, ratePaisePerG: null });

describe('crypto (A05, A06)', () => {
  const ev: LedgerEvent = { v: 1, id: 'abc', kind: 'create', entityKind: 'party', entityId: 'p', deviceId: 'd', recordedAt: 'x', prev: [], fields: { name: 'Secret' }, action: 'party.create' };
  it('round-trips and never exposes plaintext', async () => {
    const k = await importDek(randomBytes(32));
    const env = await encryptEvent(k, 'ds1', ev);
    expect(JSON.stringify(env)).not.toContain('Secret');
    expect(await decryptEvent(k, 'ds1', env)).toEqual(ev);
  });
  it('A05: tampered ciphertext, wrong key, swapped dataset, swapped id all fail', async () => {
    const k = await importDek(randomBytes(32));
    const env = await encryptEvent(k, 'ds1', ev);
    const flipped = { ...env, c: (env.c[0] === 'A' ? 'B' : 'A') + env.c.slice(1) };
    await expect(decryptEvent(k, 'ds1', flipped)).rejects.toBeInstanceOf(IntegrityError);
    await expect(decryptEvent(await importDek(randomBytes(32)), 'ds1', env)).rejects.toBeInstanceOf(IntegrityError);
    await expect(decryptEvent(k, 'other-dataset', env)).rejects.toBeInstanceOf(IntegrityError);
    await expect(decryptEvent(k, 'ds1', { ...env, id: 'zzz' })).rejects.toBeInstanceOf(IntegrityError);
  });
  it('uses a fresh nonce every time', async () => {
    const k = await importDek(randomBytes(32));
    const a = await encryptEvent(k, 'ds1', ev), b = await encryptEvent(k, 'ds1', ev);
    expect(a.n).not.toBe(b.n);
  });
  it('passphrase wraps and unwraps; wrong passphrase / wrong dataset rejected; unicode normalised', async () => {
    const raw = randomBytes(32);
    const w = await wrapDek(raw, 'correct horse battery staple', 'ds1', 1, 1000); // low iterations only to keep the test fast
    expect(await unwrapDek({ ...w, iter: 1000 } as never, 'correct horse battery staple', 'ds1').catch((e) => e)).toBeInstanceOf(IntegrityError); // iteration floor enforced
    const real = await wrapDek(raw, 'correct horse battery staple', 'ds1');
    expect(real.iter).toBe(PBKDF2_ITERATIONS);
    expect(await unwrapDek(real, 'correct horse battery staple', 'ds1')).toEqual(raw);
    await expect(unwrapDek(real, 'correct horse battery stapl', 'ds1')).rejects.toBeInstanceOf(WrongPassphraseError);
    await expect(unwrapDek(real, 'correct horse battery staple', 'other')).rejects.toBeInstanceOf(WrongPassphraseError);
    const uni = await wrapDek(raw, 'caf\u00e9 caf\u00e9 caf\u00e9 x', 'ds1');
    expect(await unwrapDek(uni, 'cafe\u0301 cafe\u0301 cafe\u0301 x', 'ds1')).toEqual(raw); // composed vs decomposed é
  });
  it('rejects weak passphrases and accepts reasonable ones', () => {
    for (const bad of ['short', 'password1234', '123456789012', 'aaaaaaaaaaaaaa']) expect(checkPassphrase(bad).ok, bad).toBe(false);
    for (const good of ['correct horse battery staple', 'Mumbai-gold-2026-xyz!']) expect(checkPassphrase(good).ok, good).toBe(true);
  });
  it('pairing payload round-trips through a real QR image', async () => {
    const raw = randomBytes(32);
    const text = encodePairing('11111111-2222-3333-4444-555555555555', raw);
    const dataUrl = await QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, scale: 6 });
    const png = PNG.sync.read(Buffer.from(dataUrl.split(',')[1], 'base64'));
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    expect(decoded?.data).toBe(text);
    expect(decodePairing(decoded!.data).dekRaw).toEqual(raw);
    expect(() => decodePairing('nonsense')).toThrow();
  });
});

describe('local writes (D01)', () => {
  it('D01: a failure inside the transaction leaves no event, outbox entry or balance change', async () => {
    const { device: d } = await firstDevice();
    const { order } = await seed(d);
    const before = [await d.db.events.count(), await d.db.outbox.count()];
    d.ledger.onBeforeCommit = () => { throw new Error('disk full'); };
    await expect(d.ledger.recordPayment(cashPay(order, 100))).rejects.toThrow('disk full');
    d.ledger.onBeforeCommit = undefined;
    expect([await d.db.events.count(), await d.db.outbox.count()]).toEqual(before);
    expect((await d.book()).orders[0].paidPaise).toBe(0);
  });
  it('rejects invalid input and dangling references', async () => {
    const { device: d } = await firstDevice();
    await expect(d.ledger.createParty({ name: '  ' })).rejects.toBeInstanceOf(ValidationError);
    await expect(d.ledger.createOrder(baseOrder('nope'))).rejects.toBeInstanceOf(ValidationError);
    const { order } = await seed(d);
    await expect(d.ledger.recordPayment({ ...cashPay(order, -5) })).rejects.toBeInstanceOf(ValidationError);
    await expect(d.ledger.voidPayment('x', '')).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('sync', () => {
  it('S01/S02/P03: create on A, join B with the recovery code, converge; offline create on B reaches A', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    const { order } = await seed(a);
    await a.engine.syncOnce();
    expect(await a.db.outbox.count()).toBe(0);
    const b = await secondDevice(store, recoveryCode);
    expect((await b.book()).orders).toHaveLength(1);
    expect(b.engine.status.offlineReady).toBe(true);

    b.transport.faults.offline = true;
    await b.ledger.recordPayment(cashPay(order, 500_000));
    await b.engine.syncOnce();
    expect(b.engine.status.online).toBe(false);
    expect(await b.db.outbox.count()).toBe(1); // pending, honestly reported
    b.transport.faults.offline = false;
    await b.engine.syncOnce();
    await a.engine.syncOnce();
    expect((await a.book()).orders[0].paidPaise).toBe(500_000);
    expect(await b.db.outbox.count()).toBe(0);
  });

  it('S03: distinct payments entered offline on both phones both survive after convergence', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    const { order } = await seed(a);
    await a.engine.syncOnce();
    const b = await secondDevice(store, recoveryCode);
    a.transport.faults.offline = b.transport.faults.offline = true;
    await a.ledger.recordPayment(cashPay(order, 1_500_000));
    await b.ledger.recordPayment(cashPay(order, 500_000));
    a.transport.faults.offline = b.transport.faults.offline = false;
    await a.engine.syncOnce(); await b.engine.syncOnce(); await a.engine.syncOnce();
    const [ba, bb] = [await a.book(), await b.book()];
    expect(ba.orders[0].paidPaise).toBe(2_000_000);
    expect(JSON.stringify(ba)).toBe(JSON.stringify(bb)); // D03 across devices
    expect(ba.orders[0].balancePaise).toBe(12_371_600 - 2_000_000);
  });

  it('S04: same-field concurrent edit becomes a visible conflict; resolving it converges both phones', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    const { order } = await seed(a);
    await a.engine.syncOnce();
    const b = await secondDevice(store, recoveryCode);
    a.transport.faults.offline = b.transport.faults.offline = true;
    await a.ledger.editOrder(order, { ratePaisePerG: 1_250_000 });
    await b.ledger.editOrder(order, { ratePaisePerG: 1_300_000 });
    a.transport.faults.offline = b.transport.faults.offline = false;
    await a.engine.syncOnce(); await b.engine.syncOnce(); await a.engine.syncOnce();
    expect((await a.book()).issues.filter((i) => i.severity === 'conflict')).toHaveLength(1);
    await a.ledger.resolve('order', order, { ratePaisePerG: 1_250_000 }, 'agreed rate');
    await a.engine.syncOnce(); await b.engine.syncOnce();
    for (const d of [a, b]) {
      const bk = await d.book();
      expect(bk.issues.filter((i) => i.severity === 'conflict')).toHaveLength(0);
      expect(bk.orders[0].fields.ratePaisePerG).toBe(1_250_000);
    }
  });

  it('S05: server accepted the write but the response was lost -> no duplicate, and the pull confirms it', async () => {
    const { device: a, store } = await firstDevice();
    const { order } = await seed(a);
    await a.engine.syncOnce();
    await a.ledger.recordPayment(cashPay(order, 777));
    const before = await store.count();
    a.transport.faults.dropResponseNextPuts = 1;
    await a.engine.syncOnce();
    expect(await store.count()).toBe(before + 1); // reached the server exactly once
    expect(await a.db.outbox.count()).toBe(0); // the pull saw our identical event and confirmed it
    expect((await a.book()).orders[0].paidPaise).toBe(777);
  });

  it('S05a: lost response AND failed pull -> stays pending, the retry is acknowledged as "exists-same", still one copy', async () => {
    const { device: a, store } = await firstDevice();
    const { order } = await seed(a);
    await a.engine.syncOnce();
    await a.ledger.recordPayment(cashPay(order, 777));
    const before = await store.count();
    a.transport.faults.dropResponseNextPuts = 1;
    a.transport.faults.failNextPulls = 1;
    await a.engine.syncOnce();
    expect(await a.db.outbox.count()).toBe(1); // cannot know -> honestly pending
    await a.db.outbox.toCollection().modify({ nextAttemptAt: 0 });
    await a.engine.syncOnce();
    expect(await store.count()).toBe(before + 1);
    expect(await a.db.outbox.count()).toBe(0);
  });

  it('S05b: same id but different ciphertext on the server is blocked as an integrity failure, never overwritten', async () => {
    const { device: a, store } = await firstDevice();
    await seed(a);
    const first = (await a.db.outbox.toArray())[0];
    await store.addEvent({ ...first.envelope, c: first.envelope.c.slice(0, -4) + 'AAAA' });
    await a.engine.syncOnce();
    expect(a.engine.status.blocked).toBe(1);
    expect((await a.db.outbox.toArray()).find((o) => o.eventId === first.eventId)!.blocked).toBeTruthy();
  });

  it('S06: interrupted pull resumes without skipping or corrupting the cursor', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    const party = await a.ledger.createParty({ name: 'P', role: 'customer' });
    for (let i = 0; i < 450; i++) await a.ledger.createOrder({ ...baseOrder(party), item: `Item ${i}` });
    await a.engine.syncOnce();
    expect(await store.count()).toBe(451);
    const b = await secondDevice(store, recoveryCode); // pulls 3 pages
    expect(await b.db.events.count()).toBe(451);
    // fresh device, interrupted halfway
    const c = await secondDevice(store, recoveryCode);
    await c.db.events.clear(); await c.db.syncState.clear(); await c.db.appMeta.put({ key: 'offlineReady', value: false });
    c.transport.faults.failNextPulls = 0;
    let calls = 0; const orig = c.transport.pull.bind(c.transport);
    c.transport.pull = async (ds, cur, lim) => { if (++calls === 2) throw new Error('killed'); return orig(ds, cur, lim); };
    await c.engine.syncOnce();
    expect(c.engine.status.offlineReady).toBe(false); // S12: not "ready" until the whole download completes
    const partial = await c.db.events.count();
    expect(partial).toBe(200);
    c.transport.pull = orig;
    await c.engine.syncOnce();
    expect(await c.db.events.count()).toBe(451);
    expect(c.engine.status.offlineReady).toBe(true);
  });

  it('S08: duplicate delivery from the transport is applied once', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    await seed(a); await a.engine.syncOnce();
    const b = await secondDevice(store, recoveryCode);
    b.transport.faults.duplicatePull = true;
    await b.engine.syncOnce({ full: true });
    expect(await b.db.events.count()).toBe(await a.db.events.count());
  });

  it('S10: failed puts back off but local writes keep working and nothing is lost', async () => {
    const { device: a } = await firstDevice();
    const { order } = await seed(a);
    a.transport.faults.failNextPuts = 100;
    await a.engine.syncOnce();
    const o = (await a.db.outbox.toArray())[0];
    expect(o.attempts).toBe(1);
    expect(o.nextAttemptAt).toBeGreaterThan(Date.now());
    await a.ledger.recordPayment(cashPay(order, 10)); // still works
    expect((await a.book()).orders[0].paidPaise).toBe(10);
  });

  it('S11: auth failure stops cloud work, flags it, and keeps pending records', async () => {
    const { device: a } = await firstDevice();
    await seed(a);
    let signedIn = false;
    a.transport.getDataset = async () => null;
    a.transport.put = async () => { const { TransportError } = await import('../src/infrastructure/sync/transport'); throw new TransportError('auth', 'Not signed in'); };
    a.transport.pull = a.transport.put as never;
    void signedIn;
    await a.engine.syncOnce();
    expect(a.engine.status.authProblem).toBe(true);
    expect(await a.db.outbox.count()).toBe(2);
  });

  it('A05b: an event encrypted with another key is quarantined, not applied', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    await seed(a); await a.engine.syncOnce();
    const evil = await encryptEvent(await importDek(randomBytes(32)), 'whatever', { v: 1, id: 'evil', kind: 'create', entityKind: 'party', entityId: 'x', deviceId: 'd', recordedAt: 'x', prev: [], fields: { name: 'Mallory', role: 'customer' }, action: 'x' });
    await store.addEvent(evil);
    const b = await secondDevice(store, recoveryCode);
    expect(b.engine.status.quarantined).toBe(1);
    expect((await b.book()).parties.map((p) => p.fields.name)).toEqual(['Ramesh Jewellers']);
  });

  it('cursor persists across restarts: a second sync pulls nothing new', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    await seed(a); await a.engine.syncOnce();
    const b = await secondDevice(store, recoveryCode);
    const n = await b.db.events.count();
    await b.engine.syncOnce();
    expect(await b.db.events.count()).toBe(n);
  });
});

describe('adding a second phone', () => {
  it('QR pairing: phone 1 re-enters passphrase, phone 2 uses the payload; no passphrase typed on phone 2', async () => {
    const { device: a, store } = await firstDevice();
    const { order } = await seed(a); await a.engine.syncOnce();
    const s1 = (await loadSession(a.db))!;
    await expect(makePairingPayload(s1, 'wrong passphrase here')).rejects.toBeInstanceOf(WrongPassphraseError);
    const payload = await makePairingPayload(s1, 'correct horse battery staple');
    const dbB = new GoldDb('pair-b-' + Math.random());
    const { StoreTransport } = await import('../src/infrastructure/sync/storeTransport');
    const { SyncEngine } = await import('../src/infrastructure/sync/engine');
    const tB = new StoreTransport(store);
    await joinWithPairing(dbB, tB, payload);
    const sB = (await loadSession(dbB))!;
    const engB = new SyncEngine(dbB, tB, sB.dek, sB.datasetId);
    await engB.syncOnce({ full: true });
    const book = projectBook((await dbB.events.toArray()).map((r) => r.event));
    expect(book.orders[0].id).toBe(order);
    expect(engB.status.offlineReady).toBe(true);
    // the key on phone 2 is non-extractable
    await expect(crypto.subtle.exportKey('raw', sB.dek)).rejects.toThrow();
  });
  it('a wrong or damaged scanned key is refused before anything is saved', async () => {
    const { device: a, store } = await firstDevice();
    await seed(a); await a.engine.syncOnce();
    const s1 = (await loadSession(a.db))!;
    const good = await makePairingPayload(s1, 'correct horse battery staple');
    const other = encodePairing(s1.datasetId, randomBytes(32));
    const dbB = new GoldDb('pair-bad-' + Math.random());
    const { StoreTransport } = await import('../src/infrastructure/sync/storeTransport');
    const t = new StoreTransport(store);
    await expect(joinWithPairing(dbB, t, other)).rejects.toThrow(/does not open this book/);
    await expect(joinWithPairing(dbB, t, good.slice(0, -6))).rejects.toThrow();
    await expect(joinWithPairing(dbB, t, encodePairing('some-other-dataset', randomBytes(32)))).rejects.toThrow(/different book/);
    expect(await dbB.keyMetadata.count()).toBe(0);
  });
  it('typed-passphrase fallback also works, and a wrong passphrase saves nothing', async () => {
    const { store } = await firstDevice();
    const dbB = new GoldDb('pw-b-' + Math.random());
    const { StoreTransport } = await import('../src/infrastructure/sync/storeTransport');
    await expect(joinWithPassphrase(dbB, new StoreTransport(store), 'nope nope nope nope')).rejects.toBeInstanceOf(WrongPassphraseError);
    expect(await dbB.keyMetadata.count()).toBe(0);
    await joinWithPassphrase(dbB, new StoreTransport(store), 'correct horse battery staple');
    expect(await dbB.keyMetadata.count()).toBe(2);
  });
});

describe('backup & restore (B01-B04)', () => {
  it('B01/B02: export includes unsynced events; restore to a clean install rebuilds identical books', async () => {
    const { device: a, recoveryCode } = await firstDevice();
    const { order } = await seed(a); // never synced
    await a.ledger.recordPayment(cashPay(order, 123_456));
    const s = (await loadSession(a.db))!;
    const bk = await exportBackup(a.db, s);
    expect(bk.count).toBe(3); expect(bk.pending).toBe(3);
    expect(bk.json).not.toContain('Ramesh'); // ciphertext only
    const fresh = new GoldDb('restore-clean-' + Math.random());
    const res = await importBackup(fresh, bk.json, null, recoveryCode);
    expect(res).toMatchObject({ added: 3, alreadyHad: 0, createdNewBook: true });
    const restored = projectBook((await fresh.events.toArray()).map((r) => r.event));
    expect(JSON.stringify(restored)).toBe(JSON.stringify(await a.book()));
    expect(await fresh.outbox.count()).toBe(3); // will upload on next sync
  });

  it('B03: wrong passphrase or a corrupted/truncated file is rejected and changes nothing', async () => {
    const { device: a, recoveryCode } = await firstDevice();
    await seed(a);
    const s = (await loadSession(a.db))!;
    const { json } = await exportBackup(a.db, s);
    const fresh = new GoldDb('restore-bad-' + Math.random());
    await expect(importBackup(fresh, json, null, 'a totally different passphrase')).rejects.toBeInstanceOf(WrongPassphraseError);
    const f = JSON.parse(json);
    const truncated = JSON.stringify({ ...f, events: f.events.slice(1) });
    await expect(importBackup(fresh, truncated, null, recoveryCode)).rejects.toBeInstanceOf(BackupError);
    const tampered = JSON.stringify({ ...f, events: [{ ...f.events[0], c: 'AAAA' + f.events[0].c.slice(4) }, ...f.events.slice(1)] });
    await expect(importBackup(fresh, tampered, null, recoveryCode)).rejects.toBeInstanceOf(BackupError);
    await expect(importBackup(fresh, 'not json', null, recoveryCode)).rejects.toBeInstanceOf(BackupError);
    expect(await fresh.events.count()).toBe(0);
    expect(await fresh.keyMetadata.count()).toBe(0);
  });

  it('B04: restoring the same file again adds nothing; a different book is refused', async () => {
    const { device: a } = await firstDevice();
    await seed(a);
    const s = (await loadSession(a.db))!;
    const { json } = await exportBackup(a.db, s);
    const again = await importBackup(a.db, json, s);
    expect(again).toMatchObject({ added: 0, alreadyHad: 2 });
    const other = await firstDevice();
    await seed(other.device);
    const otherJson = (await exportBackup(other.device.db, (await loadSession(other.device.db))!)).json;
    await expect(importBackup(a.db, otherJson, s)).rejects.toThrow(/DIFFERENT book/);
    expect(await a.db.events.count()).toBe(2);
  });

  it('B05: lost phone -> replacement gets everything that was synced; unsynced events are only in a backup', async () => {
    const { device: a, store, recoveryCode } = await firstDevice();
    const { order } = await seed(a); await a.engine.syncOnce();
    await a.ledger.recordPayment(cashPay(order, 999)); // unsynced, then the phone is "lost"
    const replacement = await secondDevice(store, recoveryCode);
    expect((await replacement.book()).orders[0].paidPaise).toBe(0); // documented limitation
    const s = (await loadSession(a.db))!;
    const { json } = await exportBackup(a.db, s);
    await importBackup(replacement.db, json, (await loadSession(replacement.db))!);
    expect((await replacement.book()).orders[0].paidPaise).toBe(999);
  });
});
