import { useEffect, useState } from 'react';
import { generateRecoveryCode, localRaw, refreshBookMetadata, relinkFromDevice } from '../application/book';
import { checkPassphrase } from '../infrastructure/crypto/crypto';
import { RecoverySave } from './Recovery';
import { recordBackupHandoff, exportBackup, importBackup } from '../infrastructure/backup/backup';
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
  const recoveryWrap = useLiveQuery(() => getMeta(rt.db.keyMetadata, 'recoveryKey'), [rt.db]);
  const owner = useLiveQuery(() => getMeta<string>(rt.db.appMeta, 'ownerUid'), [rt.db]);
  const needsUpgrade = !recoveryWrap || (rt.cloudMode === 'firebase' && !owner);
  const [sheet, setSheet] = useState<null | 'security' | 'change' | 'restore' | 'wipe' | 'login' | 'recover'>(null);
  const [exporting, setExporting] = useState(false);
  const [simOffline, setSimOffline] = useState(rt.faults?.offline ?? false);
  useEffect(() => { if (rt.faults) rt.faults.offline = simOffline; }, [simOffline, rt.faults]);

  const doExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      if (online && !needsUpgrade && rt.auth.currentId() === owner) {
        try { await refreshBookMetadata(rt.db, rt.transport, rt.session); } catch { /* backup still works offline with the saved recovery key */ }
      }
      const b = await exportBackup(rt.db, rt.session);
      const r = await shareOrDownload(b.json, b.filename);
      if (r === 'cancelled') return;
      await recordBackupHandoff(rt.db, b, r);
      toast(r === 'shared' ? 'Backup shared. Keep a copy outside this phone.' : 'Backup download requested. Keep a copy outside this phone.');
    } catch (e) { toast(errMsg(e)); }
    finally { setExporting(false); }
  };

  return (
    <>
      <div className="page-intro"><div className="eyebrow">YOUR ACCOUNT & DATA</div><h1>Settings<span className="gold-period">.</span></h1><p className="muted">Manage your books, backups and security.</p></div>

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
        <div className="small muted">{bm ? `Last file made ${ago(bm.at)} · ${bm.method === 'downloaded' ? 'download requested' : bm.method === 'shared' ? 'shared' : bm.confirmed ? 'previously confirmed saved' : 'save not verified'}` : 'No backup made yet'}</div>
        <div className="btnrow"><button disabled={exporting} onClick={doExport}>{exporting ? 'Preparing backup…' : 'Make backup file'}</button><button className="plain" onClick={() => setSheet('restore')}>Restore file</button></div>
      </div>

      <h3>Security & other phones</h3>
      <div className="card stack">
        {needsUpgrade ? <><p className="small">These are older books. Upgrade once using your original passphrase and login password. Your records stay intact.</p><button onClick={() => setSheet('security')}>Upgrade to one password</button></> : <>
          <p className="small muted">Your login password unlocks your books. Keep the emergency recovery key somewhere safe outside your phones.</p>
          <p className="small muted">To use another phone, open Gold Ledger there and sign in with the same email and password. Your books will sync automatically.</p>
          {rt.cloudMode === 'firebase' && <button className="plain" onClick={() => setSheet('change')}>Change password</button>}
          <button className="plain" onClick={() => setSheet('recover')}>Recover after password reset / replace recovery key</button>
        </>}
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

      {(sheet === 'security' || sheet === 'change' || sheet === 'recover') && <SecuritySheet rt={rt} mode={sheet} onClose={() => setSheet(null)} />}
      {sheet === 'restore' && <RestoreSheet rt={rt} onClose={() => setSheet(null)} />}
      {sheet === 'wipe' && <WipeSheet rt={rt} pending={s.pending} onClose={() => setSheet(null)} onWiped={onWiped} />}
      {sheet === 'login' && <LoginSheet rt={rt} onClose={() => setSheet(null)} />}
    </>
  );
}

function SecuritySheet({ rt, mode, onClose }: { rt: Runtime; mode: 'security' | 'change' | 'recover'; onClose: () => void }) {
  const [email, setEmail] = useState(rt.auth.current() ?? '');
  const [pw, setPw] = useState(''); const [newPw, setNewPw] = useState(''); const [repeat, setRepeat] = useState('');
  const [legacy, setLegacy] = useState(''); const [err, setErr] = useState(''); const [info, setInfo] = useState(''); const [busy, setBusy] = useState(false);
  const [recovery] = useState(() => generateRecoveryCode());
  const [downloaded, setDownloaded] = useState(false); const [replace, setReplace] = useState(mode === 'security');
  const demo = rt.cloudMode === 'demo'; const change = mode === 'change'; const upgrade = mode === 'security';
  const strength = checkPassphrase(change ? newPw : pw);
  const run = async () => {
    setBusy(true); setErr(''); setInfo('');
    let changed = false;
    try {
      if (!strength.ok) throw new Error(strength.hint);
      // Verify Auth identity and ownership BEFORE modifying Firebase Auth or cloud wrappers.
      if (!demo) {
        if (rt.auth.current() !== email) await rt.auth.signIn(email.trim(), pw);
        else await rt.auth.verifyPassword(pw);
      } else await rt.auth.signIn(email,pw);
      const uid = rt.auth.currentId();
      if (!uid) throw new Error('Sign in first.');
      const owner = await getMeta<string>(rt.db.appMeta, 'ownerUid');
      const ds = await rt.transport.getDataset();
      if (owner && owner !== uid || !ds || ds.datasetId !== rt.session.datasetId) throw new Error('This is not the account that owns these books.');
      if (upgrade && ds.recoveryKey && replace) {
        setReplace(false); setDownloaded(false);
        setInfo('These books were already upgraded on another phone. Keep the emergency key saved on that phone; you do not need a new one. Tap Upgrade books again to reconnect this phone.');
        return;
      }
      // Verify local key availability before changing the login password.
      await localRaw(rt.db, rt.session, legacy || undefined);
      if (change && !demo) { await rt.auth.changePassword(pw, newPw); changed = true; }
      await relinkFromDevice(rt.db, rt.transport, rt.session, change ? newPw : pw, uid, legacy || undefined, replace ? recovery : undefined);
      toast(change ? 'Password changed' : upgrade ? 'Books upgraded' : 'Password linked to your books');
      // Session metadata and sync guards reload; local records and queue remain untouched.
      location.reload();
    } catch(e) {
      setErr((changed ? 'Your login password changed, but linking it to the books did not finish. Keep this phone and your recovery key. Close this screen, then use Recover after password reset with the NEW password. ' : '') + errMsg(e));
    } finally { setBusy(false); }
  };
  return <Sheet title={change ? 'Change password' : upgrade ? 'Upgrade to one password' : 'Recover encrypted books'} onClose={onClose}>
    <p className="small">{change ? 'Your records stay encrypted with the same key. If the internet drops during this operation, you can finish linking the new password on this phone or with your recovery key.' : upgrade ? 'Enter the old passphrase one last time. Save the emergency key, then use only your login password.' : 'If you reset your password by email, sign in with the new password here to reconnect it to your books. You can also replace your emergency key. Keep the old key if you have older encrypted backup files; changing a wrapper cannot revoke copies already saved.'}</p>
    {!demo && <><label>Account email</label><input type="email" value={email} autoComplete="username" onChange={e=>setEmail(e.target.value)}/></>}
    <label>{change ? 'Current login password' : 'Login password'}</label><input type="password" value={pw} autoComplete="current-password" onChange={e=>setPw(e.target.value)}/>
    {change && <><label>New password</label><input type="password" autoComplete="new-password" value={newPw} onChange={e=>setNewPw(e.target.value)}/><label>Confirm new password</label><input type="password" autoComplete="new-password" value={repeat} onChange={e=>setRepeat(e.target.value)}/></>}
    {upgrade && <><label>Original passphrase</label><input type="password" value={legacy} onChange={e=>setLegacy(e.target.value)}/></>}
    <p className="small muted">{strength.hint}</p>
    {!upgrade && !change && <><button className="plain" disabled={busy||!email||demo} onClick={async()=>{try{await rt.auth.resetPassword(email.trim());setInfo('If the account exists, a reset link has been sent. Return here with your new password.');}catch(e){setErr(errMsg(e));}}}>Send email password reset</button><label style={{display:'flex',gap:8,alignItems:'center'}}><input type="checkbox" style={{width:24}} checked={replace} onChange={e=>{setReplace(e.target.checked);setDownloaded(false);}}/> Replace emergency recovery key</label></>}
    {replace && <RecoverySave code={recovery} downloaded={downloaded} onDownloaded={()=>setDownloaded(true)}/>}
    {info && <div className="banner">{info}</div>}{err && <div className="err">{err}</div>}
    <div className="btnrow"><button disabled={busy||!pw||!strength.ok||(!demo&&!email)||(change&&newPw!==repeat)||(upgrade&&!legacy)||(replace&&!downloaded)} onClick={run}>{busy?'Please wait…':change?'Change password':upgrade?'Upgrade books':'Reconnect password'}</button></div>
  </Sheet>;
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
      <p>This erases the books and the key from <b>this phone only</b>. You can connect again later with your login password or emergency recovery key.</p>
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
      <div className="btnrow" style={{ marginTop: 14 }}><button onClick={async () => { try { await rt.auth.signIn(em.trim(), pw); const owner=await getMeta<string>(rt.db.appMeta,'ownerUid'); if(owner && owner!==rt.auth.currentId()){await rt.auth.signOut();throw new Error('Use the account that owns these books.');} onClose(); rt.engine.syncOnce(); } catch (e) { setErr(errMsg(e)); } }}>Sign in</button></div>
    </Sheet>
  );
}
