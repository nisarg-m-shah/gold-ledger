import type { SVGProps } from 'react';

export type IconName = 'home' | 'parties' | 'settings' | 'plus' | 'personPlus' | 'chevron' | 'back' | 'search' | 'ledger' | 'shield' | 'close' | 'download' | 'sparkle' | 'order' | 'check';
export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/></>,
    parties: <><circle cx="9" cy="8" r="3"/><path d="M2.5 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M16 5a3 3 0 0 1 0 6m3 3a4.5 4.5 0 0 1 2.5 4v2"/></>,
    settings: <><path d="m10 3-.6 2.1-2 .9-2-.9-2 3.5L5 10.2v2.3l-1.6 1.6 2 3.5 2-.9 2 .9.6 2.4h4l.6-2.4 2-.9 2 .9 2-3.5-1.6-1.6v-2.3l1.6-1.6-2-3.5-2 .9-2-.9L14 3z"/><circle cx="12" cy="11.5" r="3"/></>,
    plus: <path d="M12 5v14M5 12h14"/>, personPlus: <><circle cx="9" cy="7" r="3.5"/><path d="M2.5 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M19 8v6m-3-3h6"/></>,
    chevron: <path d="m9 5 7 7-7 7"/>, back: <path d="m14 6-6 6 6 6"/>, search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,
    ledger: <><rect x="5" y="3" width="15" height="18" rx="2"/><path d="M9 3v18M12 8h5m-5 4h5M3 7h3m-3 5h3m-3 5h3"/></>,
    shield: <><path d="m12 3 8 3v5c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z"/><path d="m9 12 2 2 4-4"/></>, close: <path d="m6 6 12 12M18 6 6 18"/>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></>, sparkle: <path d="M12 2 14.5 9.5 22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z"/>,
    order: <><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2m6 2V2M8 9h8m-8 4h8m-8 4h5"/></>, check: <path d="m5 12 4 4L19 6"/>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" width="22" height="22" aria-hidden="true" {...props}>{paths[name]}</svg>;
}
export function Brand({ subtitle = 'PRIVATE ACCOUNTS' }: { subtitle?: string }) {
  return <div className="brand"><span className="brand-mark"><Icon name="ledger"/></span><div className="brand-type"><span>Gold Ledger</span><small>{subtitle}</small></div></div>;
}
