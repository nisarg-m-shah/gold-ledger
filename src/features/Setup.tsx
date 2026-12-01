import { useEffect, useState } from 'react';
import { createNewBook, joinWithPairing, joinWithPassphrase } from '../application/book';
import { importBackup } from '../infrastructure/backup/backup';
import { checkPassphrase } from '../infrastructure/crypto/crypto';
import { QrScan } from './Qr';
import type { Services } from '../app/runtime';
import { useAuthEmail, useOnline } from '../app/hooks';
import { errMsg } from './ui';

type Stage = 'start' | 'create' | 'join' | 'scan' | 'restore';

export function Setup({ svc, onDone }: { svc: Services; onDone: () => void }) {
  const email = useAuthEmail({ auth: svc.auth } as never);
  const online = useOnline();
  const [stage, setStage] = useState<Stage>('start');
  const [cloud, setCloud] = useState<'checking' | 'none' | 'exists' | 'offline' | 'error'>('checking');
  const [code, setCode] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [em, setEm] = useState(''); const [pw, setPw] = useState('');
  const [signup, setSignup] = useState(false);
  const [file, setFile] = useState<string | null>(null);

  useEffect(() => {
    if (!email) return;
    let dead = false;
    setCloud('checking');
    svc.transport.getDataset().then((d) => !dead && setCloud(d ? 'exists' : 'none')).catch((e) => !dead && setCloud(e?.code === 'offline' ? 'offline' : 'error'));
    return () => { dead = true; };
  }, [email, svc.transport, online]);

  const wrap = async (fn: () => Promise<void>) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } };

  const header = (
    <>
      <img src="/icon-192.png" className="logo" alt="" style={{ marginTop: 28 }} />
      <h1>Gold Ledger</h1>
    </>
  );

  if (stage === 'create') {
    const st = checkPassphrase(code);
    return (
      <>
        {header}
        <h2>Choose your passphrase</h2>
        <p>This locks your books. You will need it to add another phone without scanning, or if you ever lose both phones. <b>Nobody can reset it for you</b>, including the developer. Write it down and keep the paper safe.</p>
        <label>Passphrase</label>
        <input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" />
        <div className="small" style={{ marginTop: 6, color: code ? (st.ok ? 'var(--ok)' : 'var(--warn)') : 'var(--muted)' }}>{code ? st.hint : 'At least 12 characters. A few unrelated words works well, e.g. “blue tiger mango river”.'}</div>
        <label>Type it again</label>
        <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" />
        {err && <div className="err">{err}</div>}
        <div className="btnrow" style={{ marginTop: 16 }}>
          <button className="plain" onClick={() => setStage('start')}>Back</button>
          <button disabled={busy || !st.ok || code !== pw2} onClick={() => wrap(async () => { await createNewBook(svc.db, svc.transport, code); onDone(); })}>{busy ? 'Locking…' : 'Create my books'}</button>
        </div>
        {st.ok && pw2 && code !== pw2 && <div className="err">The two entries do not match.</div>}
      </>
    );
  }

  if (stage === 'scan')
    return (
      <>
        {header}
        <h2>Scan from your first phone</h2>
        <p className="small muted">On the first phone open Settings → “Add another phone”, enter the passphrase, then point this camera at the QR code.</p>
        {!busy && <QrScan onError={(m) => { setErr(m); }} onResult={(t) => wrap(async () => { await joinWithPairing(svc.db, svc.transport, t); onDone(); })} />}
        {busy && <p className="muted">Checking the key…</p>}
        {err && <div className="err">{err}</div>}
        <div className="btnrow" style={{ marginTop: 16 }}>
          <button className="plain" onClick={() => { setErr(''); setStage('start'); }}>Back</button>
          <button className="ghost" onClick={() => { setErr(''); setCode(''); setStage('join'); }}>Type passphrase instead</button>
        </div>
      </>
    );

  if (stage === 'join')
    return (
      <>
        {header}
        <h2>Connect this phone</h2>
        <p>Enter the passphrase you chose when the books were created.</p>
        <input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" />
        {err && <div className="err">{err}</div>}
        <div className="btnrow" style={{ marginTop: 16 }}>
          <button className="plain" onClick={() => { setErr(''); setStage('start'); }}>Back</button>
          <button disabled={busy || !code} onClick={() => wrap(async () => { await joinWithPassphrase(svc.db, svc.transport, code); onDone(); })}>{busy ? 'Unlocking…' : 'Connect'}</button>
        </div>
      </>
    );

  if (stage === 'restore')
    return (
      <>
        {header}
        <h2>Restore from a backup file</h2>
        <p className="muted small">Works without internet. You need the passphrase to open the file.</p>
        <input type="file" accept=".json,application/json" onChange={async (e) => setFile((await e.target.files?.[0]?.text()) ?? null)} />
        <label>Passphrase</label>
        <input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="none" autoCorrect="off" />
        {err && <div className="err">{err}</div>}
        <div className="btnrow" style={{ marginTop: 16 }}>
          <button className="plain" onClick={() => setStage('start')}>Back</button>
          <button disabled={busy || !file} onClick={() => wrap(async () => { await importBackup(svc.db, file!, null, code); onDone(); })}>Restore</button>
        </div>
      </>
    );

  // start
  return (
    <>
      {header}
      <p className="muted">Private gold accounts that work without internet.</p>
      {svc.cloudMode === 'demo' && <div className="banner gold"><b>Demo mode</b>No Firebase account is configured, so the “cloud” is simulated inside this browser. Everything else (offline storage, encryption, sync logic) is real.</div>}
      {svc.cloudMode === 'firebase' && !email && (
        <>
          <h2>{signup ? 'Create your account' : 'Sign in'}</h2>
          {signup && <p className="small muted">This is your login for the cloud copy of your books. It is separate from the passphrase you will choose next, which keeps the books themselves private.</p>}
          <label>Email</label><input value={em} type="email" autoCapitalize="none" autoComplete="username" onChange={(e) => setEm(e.target.value)} />
          <label>{signup ? 'Choose a login password' : 'Login password'}</label><input value={pw} type="password" autoComplete={signup ? 'new-password' : 'current-password'} onChange={(e) => setPw(e.target.value)} />
          {err && <div className="err">{err}</div>}
          <div className="btnrow" style={{ marginTop: 16 }}>
            <button disabled={busy || !online || !em || pw.length < (signup ? 8 : 1)} onClick={() => wrap(() => (signup ? svc.auth.signUp(em.trim(), pw) : svc.auth.signIn(em.trim(), pw)))}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
          </div>
          <p style={{ textAlign: 'center' }}><button className="back" onClick={() => { setErr(''); setSignup(!signup); }}>{signup ? 'I already have an account' : 'New here? Create an account'}</button></p>
          {signup && pw.length > 0 && pw.length < 8 && <div className="small muted">Use at least 8 characters.</div>}
          {!online && <p className="err">First-time setup needs internet.</p>}
        </>
      )}
      {email && (
        <>
          {cloud === 'checking' && <p className="muted">Checking your account…</p>}
          {cloud === 'offline' && <div className="banner"><b>No internet</b>First-time setup needs a connection. You can still restore from a backup file below.</div>}
          {cloud === 'error' && <div className="banner bad"><b>Could not reach the cloud</b>Try again in a moment.</div>}
          {cloud === 'none' && (
            <>
              <h2>Start your books</h2>
              <p>No books exist in this account yet. Create them on this phone first.</p>
              <div className="btnrow"><button onClick={() => { setErr(''); setCode(''); setPw2(''); setStage('create'); }}>Create new books</button></div>
            </>
          )}
          {cloud === 'exists' && (
            <>
              <h2>Books found</h2>
              <p>Your books already exist. Connect this phone by scanning a code from your first phone, or by typing your passphrase.</p>
              <div className="btnrow"><button onClick={() => { setErr(''); setStage('scan'); }}>Scan from first phone</button><button className="plain" onClick={() => { setCode(''); setErr(''); setStage('join'); }}>Type passphrase</button></div>
            </>
          )}
          {err && <div className="err">{err}</div>}
        </>
      )}
      <div className="btnrow" style={{ marginTop: 24 }}><button className="ghost" onClick={() => { setErr(''); setCode(''); setStage('restore'); }}>Restore from a backup file</button></div>
    </>
  );
}
