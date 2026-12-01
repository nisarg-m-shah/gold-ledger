import { Icon } from './Icons';
export function RecoverySave({ code, downloaded, onDownloaded }: { code: string; downloaded: boolean; onDownloaded: () => void }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Gold Ledger emergency recovery key\n\n${code}\n\nKeep private, offline and separate from your phone. This unlocks encrypted books after a password reset. Never send it to the developer.\n`], {type:'text/plain'}));
    const a = document.createElement('a'); a.href = url; a.download = 'gold-ledger-recovery.txt'; document.body.appendChild(a);
    try { a.click(); onDownloaded(); }
    finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  };
  return <div className="card stack recovery-card">
    <h3>Save your emergency recovery key</h3>
    <p className="small">You only need this if you forget your password and cannot use a connected phone. Keep a private copy away from both phones. Anyone with this key and access to the encrypted records can decrypt them.</p>
    <code className="recovery-code" style={{overflowWrap:'anywhere', userSelect:'all'}}>{code}</code>
    <button type="button" className="plain" onClick={download}><Icon name="download"/>{downloaded ? 'Download recovery key again' : 'Download recovery key'}</button>
    {downloaded && <div className="small" role="status">Download requested. Make sure the file is saved somewhere safe, then continue.</div>}
  </div>;
}
