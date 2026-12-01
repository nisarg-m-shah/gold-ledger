import { useEffect, useState, type ReactNode } from 'react';
import { ValidationError } from '../application/ledger';
import type { SyncStatus } from '../infrastructure/sync/engine';
import { Icon } from './Icons';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="grab" />
        <div className="sheet-heading row between"><div><span className="eyebrow">GOLD LEDGER</span><h1>{title}</h1></div><button className="plain small icon-close" onClick={onClose} aria-label="Close"><Icon name="close"/></button></div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label>{label}</label>
      {children}
      {hint && <div className="muted small" style={{ marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

let pushToast: (m: string) => void = () => {};
export const toast = (m: string) => pushToast(m);
export function ToastHost() {
  const [m, setM] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    pushToast = (msg) => { setM(msg); clearTimeout(t); t = setTimeout(() => setM(null), 3200); };
    return () => clearTimeout(t);
  }, []);
  return m ? <div className="toast" role="status">{m}</div> : null;
}

export const errMsg = (e: unknown) => (e instanceof ValidationError ? e.problems.join('. ') : e instanceof Error ? e.message : String(e));
export const shortDevice = (id: string, mine: string) => (id === mine ? 'this phone' : `phone ${id.slice(0, 4)}`);
export const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

export function StatusPill({ s, online, onClick }: { s: SyncStatus; online: boolean; onClick?: () => void }) {
  let cls = 'ok', text = s.lastSyncAt ? `Up to date · ${ago(s.lastSyncAt)}` : 'Up to date';
  if (!s.offlineReady) { cls = 'warn'; text = 'Setting up…'; }
  else if (s.authProblem) { cls = 'bad'; text = s.pending ? `Sign in needed · ${s.pending} waiting` : 'Sign in needed'; }
  else if (s.blocked || s.quarantined) { cls = 'bad'; text = 'Needs attention'; }
  else if (!online || s.online === false) { cls = 'warn'; text = s.pending ? `Offline · ${s.pending} waiting` : 'Offline'; }
  else if (s.phase === 'syncing') { cls = ''; text = 'Syncing…'; }
  else if (s.lastError) { cls = 'bad'; text = `Sync problem · ${s.pending} waiting`; }
  else if (s.pending) { cls = 'warn'; text = `${s.pending} waiting to sync`; }
  return (
    <span className={`pill sync-pill ${cls}`} role="status">{onClick ? <button type="button" className="sync-button" onClick={onClick}><span className="dot"/> {text}</button> : <><span className="dot"/> {text}</>}</span>
  );
}

export function Back({ to, label = 'Back' }: { to: string; label?: string }) {
  return <div className="topbar"><button className="back" onClick={() => (location.hash = to)}><Icon name="back"/> {label}</button></div>;
}
