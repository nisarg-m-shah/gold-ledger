import { useState } from 'react';
import { createPasswordBook, generateRecoveryCode, openPasswordBook, recoverPasswordBook, upgradeLegacyBook } from '../application/book';
import { importBackup } from '../infrastructure/backup/backup';
import { checkPassphrase } from '../infrastructure/crypto/crypto';
import { RecoverySave } from './Recovery';
import type { Services } from '../app/runtime';
import { useAuthEmail, useOnline } from '../app/hooks';
import { errMsg } from './ui';
import { Brand, Icon } from './Icons';

type Stage = 'login' | 'create' | 'legacy' | 'recover' | 'restore' | 'connect';
export function Setup({ svc, onDone }: { svc: Services; onDone: () => void }) {
  const email = useAuthEmail({ auth: svc.auth } as never);
  const online = useOnline();
  const [stage, setStage] = useState<Stage>('login');
  const [em, setEm] = useState(email ?? '');
  const [pw, setPw] = useState('');
  const [signup, setSignup] = useState(false);
  const [legacy, setLegacy] = useState('');
  const [recovery, setRecovery] = useState('');
  const [downloaded, setDownloaded] = useState(false);
  const [secret, setSecret] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [cloudExists, setCloudExists] = useState(false);
  const demo = svc.cloudMode === 'demo';
  const strength = checkPassphrase(pw);
  const uid = () => { const id = svc.auth.currentId(); if (!id) throw new Error('Sign in first.'); return id; };
  const run = async (fn: () => Promise<void>) => {setBusy(true);setErr('');setInfo('');try {await fn();} catch(e){setErr(errMsg(e));}finally{setBusy(false);}};
  const done = () => {setPw('');setLegacy('');setRecovery('');setSecret('');onDone();};
  const startRecoverySave = (s: 'create'|'legacy') => {setRecovery(generateRecoveryCode());setDownloaded(false);setStage(s);};
  const login = async () => {
    if (demo) await svc.auth.signIn('demo@this-browser',pw);
    else if (signup) await svc.auth.signUp(em.trim(),pw);
    else await svc.auth.signIn(em.trim(),pw);
    const ds = await svc.transport.getDataset();
    setCloudExists(!!ds);
    if (!ds) {startRecoverySave('create');return;}
    if (!ds.recoveryKey) {startRecoverySave('legacy');return;}
    setStage('connect');
    try {await openPasswordBook(svc.db,svc.transport,pw,uid());done();} catch(e) {setErr(errMsg(e));}
  };
  const back = () => {setErr('');setInfo('');setSecret('');setLegacy('');setStage('login');};
  return <div className="setup-layout"><div className="setup-brand"><Brand/><div className="setup-art" aria-hidden="true"><Icon name="ledger" width="92" height="92"/></div><div className="eyebrow">YOUR PRIVATE LEDGER</div><h1>Every detail.<br/>Accounted for<span className="gold-period">.</span></h1><p>Private gold accounts that work without internet.</p><span className="secure-note"><Icon name="shield"/> Encrypted on your device</span></div><div className="setup-panel">
    {demo && <div className="banner gold"><b>Demo mode</b>Simulated cloud inside this browser. Use fictional records.</div>}
    {stage === 'login' && <>
      <h2>{demo ? 'Open your demo books' : signup ? 'Create your account' : 'Sign in'}</h2>
      {!demo && <><label>Email</label><input type="email" value={em} autoComplete="username" autoCapitalize="none" onChange={e=>setEm(e.target.value)}/></>}
      <label>Password</label><input type="password" value={pw} autoComplete={signup?'new-password':'current-password'} onChange={e=>setPw(e.target.value)}/>
      {(signup||demo) && <p className="small muted">{pw ? strength.hint : 'Choose at least 12 characters. This also protects your encrypted records.'}</p>}
      <div className="btnrow"><button disabled={busy||!online||(!demo&&!em)||!pw||(signup&&!strength.ok)} onClick={()=>run(()=>login())}>{busy?'Please wait…':signup?'Create account':'Sign in'}</button></div>
      {!demo && <><p><button className="back" disabled={busy} onClick={()=>{setSignup(!signup);setErr('');}}>{signup?'I already have an account':'New here? Create an account'}</button></p>
      {!signup && <button className="plain" disabled={busy||!online||!em} onClick={()=>run(async()=>{await svc.auth.resetPassword(em.trim());setInfo('If the account exists, a reset link was sent. Reset the password, then sign in here. You may need your recovery key or a connected phone.');})}>Forgot password?</button>}</>}
      {!online && <p className="err">First-time setup needs internet.</p>}
    </>}
    {(stage==='create'||stage==='legacy') && <>
      <h2>{stage==='create'?'Set up your books':'Upgrade your existing books'}</h2>
      <p className="small">{stage==='legacy'?'Enter your old encryption passphrase one last time. Existing records will not be re-encrypted or deleted.':'Encryption is automatic. Your login password is all you need for normal use.'}</p>
      {stage==='legacy'&&<><label>Original passphrase</label><input type="password" value={legacy} onChange={e=>setLegacy(e.target.value)} /></>}
      {!strength.ok&&<p className="err">Your login password must be strengthened before creating or upgrading books. {strength.hint} Use password reset or change it on an existing phone.</p>}
      <RecoverySave key={recovery} code={recovery} downloaded={downloaded} onDownloaded={()=>setDownloaded(true)}/>
      <div className="btnrow"><button className="plain" disabled={busy} onClick={back}>Back</button><button disabled={busy||!downloaded||!strength.ok||(stage==='legacy'&&!legacy)} onClick={()=>run(async()=>{
        if (!demo) await svc.auth.verifyPassword(pw);
        if(stage==='create') await createPasswordBook(svc.db,svc.transport,pw,recovery,uid());
        else await upgradeLegacyBook(svc.db,svc.transport,pw,legacy,recovery,uid());
        done();
      })}>{busy?'Securing books…':stage==='create'?'Create my books':'Upgrade books'}</button></div>
    </>}
    {stage==='connect' && <><h2>Connect your books</h2><p>Your account is signed in, but the books could not be opened with this password. If you reset it by email, use the emergency recovery key, or on an already connected phone open Settings → Recover after password reset, then sign in here again.</p>
      <button disabled={busy} onClick={()=>run(async()=>{await openPasswordBook(svc.db,svc.transport,pw,uid());done();})}>Retry unlock</button>
      <div className="btnrow"><button className="plain" onClick={()=>{setErr('');setStage('recover');}}>Use emergency recovery key</button><button className="plain" onClick={back}>Back</button></div></>}
    {stage==='recover' && <><h2>Recover encrypted books</h2><p>Enter the emergency recovery key saved when setting up the books. Your current login password will be linked to the original encryption key.</p>
      <label>Recovery key</label><input value={secret} autoComplete="off" spellCheck={false} onChange={e=>setSecret(e.target.value)}/>
      <div className="btnrow"><button className="plain" disabled={busy} onClick={()=>setStage('connect')}>Back</button><button disabled={busy||!secret||!strength.ok} onClick={()=>run(async()=>{if(!demo)await svc.auth.verifyPassword(pw);await recoverPasswordBook(svc.db,svc.transport,pw,secret,uid());done();})}>Recover books</button></div>
      {!strength.ok&&<p className="err">Choose a stronger login password using email reset first.</p>}</>}
    {stage==='restore' && <><h2>Restore demo backup</h2><input type="file" accept=".json,application/json" onChange={async e=>setFile((await e.target.files?.[0]?.text())??null)}/><label>Password or recovery key (old backups: old passphrase)</label><input type="password" value={secret} onChange={e=>setSecret(e.target.value)}/><div className="btnrow"><button className="plain" onClick={back}>Back</button><button disabled={busy||!file||!secret} onClick={()=>run(async()=>{await importBackup(svc.db,file!,null,secret);done();})}>Restore</button></div></>}
    {err&&<div className="err">{err}</div>}{info&&<div className="banner">{info}</div>}
    {stage==='login'&&email&&!demo&&<button className="plain" disabled={busy} onClick={()=>run(async()=>{await svc.auth.signOut();setEm('');setSignup(false);setPw('');})}>Use a different account</button>}
    {stage==='login'&&demo&&<button className="plain" onClick={()=>setStage('restore')}>Restore demo backup</button>}
    {stage==='login'&&!demo&&<p className="small muted">To restore a backup, first sign in and connect your books, then choose Restore file in Settings.</p>}
    {stage==='connect'&&cloudExists&&<p className="small muted">Do not create new books to recover old records.</p>}
  </div></div>;
}
