import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createNewBook, createPasswordBook, generateRecoveryCode, loadSession, openPasswordBook, recoverPasswordBook, relinkFromDevice, upgradeLegacyBook } from '../src/application/book';
import { GoldDb, getMeta } from '../src/infrastructure/local/db';
import { MemoryStore, StoreTransport } from '../src/infrastructure/sync/storeTransport';
import { Ledger } from '../src/application/ledger';
import { SyncEngine } from '../src/infrastructure/sync/engine';
import { exportBackup, importBackup, recordBackupHandoff } from '../src/infrastructure/backup/backup';
const PW = 'blue tiger mango river 2026';
const NEXT = 'green dolphin coral 2027!';
const OLD = 'old books purple flower';
const UID = 'owner-one';
const db = () => new GoldDb(`credentials-${crypto.randomUUID()}`);

async function fresh() {
  const a = db(), store = new MemoryStore(), t = new StoreTransport(store), recovery = generateRecoveryCode();
  await createPasswordBook(a,t,PW,recovery,UID);
  return {a, store, t, recovery, s:(await loadSession(a))!};
}

describe('single password and recovery', () => {
  it('creates one book, never stores either plaintext secret, and connects another phone with the login password', async () => {
    const {a,t,s,recovery,store}=await fresh();
    const cloud=JSON.stringify(store.dataset);
    expect(cloud).not.toContain(PW); expect(cloud).not.toContain(recovery);
    await expect(createPasswordBook(db(),t,PW,recovery,UID)).rejects.toThrow();
    const b=db(); await expect(openPasswordBook(b,t,NEXT,UID)).rejects.toThrow();
    expect(await b.keyMetadata.count()).toBe(0);
    await openPasswordBook(b,t,PW,UID);
    expect((await loadSession(b))?.datasetId).toBe(s.datasetId);
    expect((await loadSession(a))?.dek.extractable).toBe(false);
  });
  it('recovery on a replacement phone preserves events and permits the new password', async () => {
    const {a,t,s,recovery}=await fresh();
    await new Ledger(a,s.dek,s.datasetId,s.deviceId).createParty({name:'Private customer',role:'customer'});
    await new SyncEngine(a,t,s.dek,s.datasetId).syncOnce();
    const b=db(); await expect(recoverPasswordBook(b,t,NEXT,generateRecoveryCode(),UID)).rejects.toThrow();
    await recoverPasswordBook(b,t,NEXT,recovery,UID);
    const c=db(); await expect(openPasswordBook(c,t,PW,UID)).rejects.toThrow();
    await openPasswordBook(c,t,NEXT,UID); const cs=(await loadSession(c))!;
    await new SyncEngine(c,t,cs.dek,cs.datasetId).syncOnce();
    expect((await c.events.toArray())[0].event.fields.name).toBe('Private customer');
  });
  it('relinks from authorised phone without original password; retains pending writes and rejects mismatched account', async () => {
    const {a,t,s}=await fresh();
    await new Ledger(a,s.dek,s.datasetId,s.deviceId).createParty({name:'Pending',role:'customer'});
    await expect(relinkFromDevice(a,t,s,NEXT,'other-uid')).rejects.toThrow();
    await relinkFromDevice(a,t,s,NEXT,UID);
    expect(await a.outbox.count()).toBe(1); expect((await loadSession(a))?.deviceId).toBe(s.deviceId);
    await openPasswordBook(db(),t,NEXT,UID);
  });
  it('migrates legacy books in place and leaves ciphertext and outbox unchanged', async () => {
    const a=db(),t=new StoreTransport(new MemoryStore()); await createNewBook(a,t,OLD);
    const s=(await loadSession(a))!; await new Ledger(a,s.dek,s.datasetId,s.deviceId).createParty({name:'Legacy',role:'customer'});
    const old=await a.events.toArray(), recovery=generateRecoveryCode();
    await upgradeLegacyBook(a,t,PW,OLD,recovery,UID,s);
    expect(await a.events.toArray()).toEqual(old); expect(await a.outbox.count()).toBe(1);
    await openPasswordBook(db(),t,PW,UID);
  });
  it('records backup handoff without claiming a verified save; cancelled exports leave previous status intact', async () => {
    const {a,s}=await fresh();
    const first=await exportBackup(a,s);
    expect(await getMeta(a.backupMeta,'lastExport')).toBeUndefined();
    await recordBackupHandoff(a,first,'downloaded');
    const prior=await getMeta(a.backupMeta,'lastExport');
    expect(prior).toMatchObject({count:0,pending:0,confirmed:false,method:'downloaded'});
    await new Ledger(a,s.dek,s.datasetId,s.deviceId).createParty({name:'Later',role:'customer'});
    const second=await exportBackup(a,s);
    expect(await getMeta(a.backupMeta,'lastExport')).toEqual(prior);
    await recordBackupHandoff(a,second,'shared');
    expect(await getMeta(a.backupMeta,'lastExport')).toMatchObject({count:1,pending:1,confirmed:false,method:'shared'});
  });
  it('encrypted backup restores using the emergency key without internet', async () => {
    const {a,s,recovery}=await fresh();
    await new Ledger(a,s.dek,s.datasetId,s.deviceId).createParty({name:'Backup secret',role:'customer'});
    const b=await exportBackup(a,s); expect(b.json).not.toContain('Backup secret');
    const restored=db(); await importBackup(restored,b.json,null,recovery);
    expect(await restored.events.count()).toBe(1);
  });
});
