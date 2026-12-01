import { useEffect, useState } from 'react';
import { makePairingPayload, verifyPassphrase } from '../application/book';
import { QrShow } from './Qr';
import { confirmBackupSaved, exportBackup, importBackup } from '../infrastructure/backup/backup';
import { wipeLocal } from '../infrastructure/local/db';
import type { Runtime } from '../app/runtime';
import { useAuthEmail, useBackupMeta, useOnline, useSyncStatus } from '../app/hooks';
import { loadSample } from '../app/sampleData';
import { Sheet, StatusPill, ago, errMsg, toast } from './ui';
import { getMeta } from '../infrastructure/local/db';
import { useLiveQuery } from 'dexie-react-hooks';

export async function shareOrDownload(json: string, filename: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([json], filename, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Gold Ledger backup' }); return 'shared'; }
    catch (e) { if ((e as Error).name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return 'downloaded';
}

export function Settings({ rt, onWiped, persisted }: { rt: Runtime; onWiped: () => void; persisted: boolean | null }) {
  const s = useSyncStatus(rt);
  const online = useOnline();
  const email = useAuthEmail(rt);
  const bm = useBackupMeta(rt);
  const verifiedAt = useLiveQuery(() => getMeta<number>(rt.db.appMeta, 'passphraseVerifiedAt'), [rt.db]);
  const [sheet, setSheet] = useState<null | 'verify' | 'restore' | 'wipe' | 'saved' | 'login' | 'pair'>(null);
  const [simOffline, setSimOffline] = useState(rt.faults?.offline ?? false);
  useEffect(() => { if (rt.faults) rt.faults.offline = simOffline; }, [simOffline, rt.faults]);

  const doExport = async () => {
    try {
      const b = await exportBackup(rt.db, rt.session);
      const r = await shareOrDownload(b.json, b.filename);
      if (r !== 'cancelled') setSheet('saved');
    } catch (e) { toast(errMsg(e)); }
  };

  return (
    <>
      <h1>Settings</h1>

      <h3>Sync</h3>
      <div className="card stack">
        <div className="row between"><StatusPill s={s} online={online} /><button className="small" onClick={() => rt.engine.syncOnce()}>Sync now</button></div>
        <div className="small muted">Waiting to upload: {s.pending} · Last sync: {s.lastSyncAt ? ago(s.lastSyncAt) : 'never'}</div>
        {s.lastError && <div className="err">{s.lastError}</div>}
        {s.quarantined > 0 && <div className="err">{s.quarantined} item(s) from the cloud could not be verified and were set aside (not applied).</div>}
        {s.blocked > 0 && <div className="err">{s.blocked} change(s) are blocked by an integrity problem. Contact the developer; do not retry.</div>}
        <div className="small muted">Account: {email ?? 'signed out'}{rt.cloudMode === 'demo' ? ' (demo cloud)' : ''}</div>
        {rt.cloudMode === 'firebase' && email && <button className="ghost small" onClick={() => rt.auth.signOut()}>Sign out of cloud (keeps data on this phone)</button>}
        {rt.cloudMode === 'firebase' && !email && <button className="small" onClick={() => setSheet('login')}>Sign in again</button>}
      </div>

      <h3>Backup</h3>
      <div className="card stack">
        <p className="small" style={{ margin: 0 }}>Syncing is not a backup. Save a backup file somewhere that is <b>not</b> this phone (Files, Google Drive, WhatsApp to yourself).</p>
        <div className="small muted">{bm ? `Last file made ${ago(bm.at)} · ${bm.confirmed ? 'you confirmed it was saved' : 'not confirmed as saved'}` : 'No backup made yet'}</div>
        <div className="btnrow"><button onClick={doExport}>Make backup file</button><button className="plain" onClick={() => setSheet('restore')}>Restore file</button></div>
      </div>

      <h3>Passphrase & other phones</h3>
      <div className="card stack">
        <div className="small muted">{verifiedAt ? `Passphrase last checked ${ago(verifiedAt)}` : 'Passphrase not checked yet'}. It is not stored on this phone.</div>
        <button onClick={() => setSheet('pair')}>Add another phone (show QR)</button>
        <button className="plain" onClick={() => setSheet('verify')}>Check my passphrase</button>
      </div>

      <h3>This phone</h3>
      <div className="card small stack">
        <div>Ready for offline use: <b>{s.offlineReady ? 'yes' : 'no (download not finished)'}</b></div>
        <div>Protected from automatic cleanup by the browser: <b>{persisted === null ? 'unknown on this browser' : persisted ? 'yes' : 'not guaranteed'}</b></div>
        <div className="muted">Phone id {rt.session.deviceId.slice(0, 8)} · Book {rt.session.datasetId.slice(0, 8)}</div>
        <button className="danger small" onClick={() => setSheet('wipe')}>Remove data from this phone…</button>
      </div>

      <h3>Prototype tools</h3>
      <div className="card stack">
        <button className="plain" onClick={() => location.hash = '/about'}>About this prototype & questions</button>
        <button className="plain" onClick={async () => { await loadSample(rt.ledger); toast('Sample records added'); }}>Add sample records</button>
        <button className="plain" onClick={() => rt.engine.syncOnce({ full: true })}>Full re-check with cloud</button>
        {rt.faults && <label style={{ display: 'flex', gap: 10, alignItems: 'center', margin: 0 }}><input type="checkbox" style={{ width: 22, minHeight: 22 }} checked={simOffline} onChange={(e) => setSimOffline(e.target.checked)} /> Pretend there is no internet (demo only)</label>}
        {rt.cloudMode === 'demo' && <div className="small muted">Tip: open this page with <code>?device=B</code> at the end of the address in another tab to try a second phone.</div>}
      </div>

      {sheet === 'saved' && (
        <Sheet title="Is the file saved?" onClose={() => setSheet(null)}>
          <p>Check that the backup file is really in Files, Drive or wherever you sent it. Tap below only when you have seen it there.</p>
          <div className="btnrow"><button onClick={async () => { await confirmBackupSaved(rt.db); setSheet(null); toast('Backup confirmed'); }}>Yes, it is saved</button><button className="plain" onClick={() => setSheet(null)}>Not yet</button></div>
        </Sheet>
      )}
      {sheet === 'verify' && <CodeSheet title="Check passphrase" cta="Check" onClose={() => setSheet(null)} onSubmit={async (c) => { if (!(await verifyPassphrase(rt.db, rt.session, c))) throw new Error('That passphrase does not match this book.'); toast('Passphrase is correct'); }} />}
      {sheet === 'pair' && <PairSheet rt={rt} onClose={() => setSheet(null)} />}
      {sheet === 'restore' && <RestoreSheet rt={rt} onClose={() => setSheet(null)} />}
      {sheet === 'wipe' && <WipeSheet rt={rt} pending={s.pending} onClose={() => setSheet(null)} onWiped={onWiped} />}
      {sheet === 'login' && <LoginSheet rt={rt} onClose={() => setSheet(null)} />}
    </>
  );
}

function CodeSheet({ title, cta, onClose, onSubmit }: { title: string; cta: string; onClose: () => void; onSubmit: (code: string) => Promise<void> }) {
  const [c, setC] = useState(''); const [err, setErr] = useState('');
  return (
    <Sheet title={title} onClose={onClose}>
      <input type="password" value={c} onChange={(e) => setC(e.target.value)} placeholder="Passphrase" autoCapitalize="none" autoCorrect="off" autoFocus />
      {err && <div className="err">{err}</div>}
      <div className="btnrow" style={{ marginTop: 14 }}><button onClick={async () => { try { await onSubmit(c); onClose(); } catch (e) { setErr(errMsg(e)); } }}>{cta}</button></div>
    </Sheet>
  );
}

function PairSheet({ rt, onClose }: { rt: Runtime; onClose: () => void }) {
  const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [payload, setPayload] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return (
    <Sheet title="Add another phone" onClose={onClose}>
      {!payload ? (
        <>
          <p className="small muted">1. On the new phone choose “Scan from first phone”. 2. Enter your passphrase here to show the code. 3. Point the new phone at this screen.</p>
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Passphrase" autoCapitalize="none" autoCorrect="off" autoFocus />
          {err && <div className="err">{err}</div>}
          <div className="btnrow" style={{ marginTop: 14 }}><button disabled={busy || !pw} onClick={async () => { setBusy(true); try { setPayload(await makePairingPayload(rt.session, pw)); setErr(''); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } }}>{busy ? 'Unlocking…' : 'Show QR code'}</button></div>
        </>
      ) : <QrShow text={payload} onExpire={() => { setPayload(null); setPw(''); onClose(); }} />}
    </Sheet>
  );
}

function RestoreSheet({ rt, onClose }: { rt: Runtime; onClose: () => void }) {
  const [file, setFile] = useState<string | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  return (
    <Sheet title="Restore backup file" onClose={onClose}>
      <p className="small muted">Adds anything missing. Nothing on this phone is deleted or replaced. A file from a different book is refused.</p>
      <input type="file" accept=".json,application/json" onChange={async (e) => setFile((await e.target.files?.[0]?.text()) ?? null)} />
      {err && <div className="err">{err}</div>}{msg && <div className="banner ok">{msg}</div>}
      <div className="btnrow" style={{ marginTop: 14 }}>
        <button disabled={!file} onClick={async () => {
          try { const r = await importBackup(rt.db, file!, rt.session); setErr(''); setMsg(`Added ${r.added} change(s); ${r.alreadyHad} were already here.`); rt.engine.refreshCounts(); rt.engine.syncOnce(); }
          catch (e) { setMsg(''); setErr(errMsg(e)); }
        }}>Restore</button>
      </div>
    </Sheet>
  );
}

function WipeSheet({ rt, pending, onClose, onWiped }: { rt: Runtime; pending: number; onClose: () => void; onWiped: () => void }) {
  const [t, setT] = useState(''); const [ack, setAck] = useState(false);
  const ok = t === 'REMOVE' && (pending === 0 || ack);
  return (
    <Sheet title="Remove data from this phone" onClose={onClose}>
      <p>This erases the books and the key from <b>this phone only</b>. You can connect again later with your passphrase or by scanning from another phone.</p>
      {pending > 0 && (
        <div className="banner bad"><b>{pending} change(s) have not reached the cloud.</b>They will be lost unless you make a backup file first.
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'inherit' }}><input type="checkbox" style={{ width: 22, minHeight: 22 }} checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand they will be lost</label></div>
      )}
      <label>Type REMOVE to confirm</label>
      <input value={t} onChange={(e) => setT(e.target.value)} autoCapitalize="characters" />
      <div className="btnrow" style={{ marginTop: 14 }}><button className="danger" disabled={!ok} onClick={async () => { await wipeLocal(rt.db); onWiped(); }}>Remove</button></div>
    </Sheet>
  );
}

function LoginSheet({ rt, onClose }: { rt: Runtime; onClose: () => void }) {
  const [em, setEm] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState('');
  return (
    <Sheet title="Sign in" onClose={onClose}>
      <label>Email</label><input value={em} type="email" autoCapitalize="none" onChange={(e) => setEm(e.target.value)} />
      <label>Password</label><input value={pw} type="password" onChange={(e) => setPw(e.target.value)} />
      {err && <div className="err">{err}</div>}
      <div className="btnrow" style={{ marginTop: 14 }}><button onClick={async () => { try { await rt.auth.signIn(em.trim(), pw); onClose(); rt.engine.syncOnce(); } catch (e) { setErr(errMsg(e)); } }}>Sign in</button></div>
    </Sheet>
  );
}
