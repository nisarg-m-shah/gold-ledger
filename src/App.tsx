import { useCallback, useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { buildRuntime, createServices, type Runtime, type Services } from './app/runtime';
import { useBackupMeta, useBook, useEvents, useHashRoute, useOnline, useSyncStatus } from './app/hooks';
import { About } from './features/About';
import { Home, Issues, OrderPage, PartyPage, Parties } from './features/Screens';
import { Settings } from './features/Settings';
import { Setup } from './features/Setup';
import { StatusPill, ToastHost, ago } from './features/ui';
import { Brand, Icon, type IconName } from './features/Icons';

export function App() {
  const [svc, setSvc] = useState<Services | null>(null);
  const [rt, setRt] = useState<Runtime | null>(null);
  const [fatal, setFatal] = useState('');

  useEffect(() => {
    (async () => {
      const s = await createServices();
      await Promise.race([s.auth.ready(), new Promise((r) => setTimeout(r, 4000))]); // don't block offline launches on auth
      setSvc(s);
      setRt(await buildRuntime(s));
    })().catch((e) => setFatal(String(e?.message ?? e)));
  }, []);

  const rebuild = useCallback(async () => { if (svc) setRt(await buildRuntime(svc)); }, [svc]);

  if (fatal) return <div className="banner bad" style={{ marginTop: 24 }}><b>Could not start</b>{fatal}</div>;
  if (!svc) return <p className="muted" style={{ paddingTop: 40 }}>Starting…</p>;
  return (
    <>
      {rt ? <Main key={rt.session.datasetId} rt={rt} onWiped={() => setRt(null)} /> : <Setup svc={svc} onDone={rebuild} />}
      <ToastHost />
    </>
  );
}

function Main({ rt, onWiped }: { rt: Runtime; onWiped: () => void }) {
  const events = useEvents(rt);
  const book = useBook(events);
  const status = useSyncStatus(rt);
  const online = useOnline();
  const bm = useBackupMeta(rt);
  const [route] = useHashRoute();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW();

  // Sync triggers: start, foreground, connectivity change, after a local write, and a bounded periodic check while visible.
  useEffect(() => {
    const go = () => { void rt.engine.syncOnce(); };
    go();
    const iv = setInterval(() => document.visibilityState === 'visible' && go(), 60_000);
    const vis = () => document.visibilityState === 'visible' && go();
    document.addEventListener('visibilitychange', vis);
    addEventListener('online', go);
    const unAuth = rt.auth.onChange(go);
    rt.db.events.hook('creating', (_k, obj, tx) => { if (obj.source === 'local') tx.on('complete', () => setTimeout(go, 200)); });
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', vis); removeEventListener('online', go); unAuth(); };
  }, [rt]);

  useEffect(() => {
    (async () => {
      try {
        if (!navigator.storage?.persist) return;
        setPersisted((await navigator.storage.persisted()) || (await navigator.storage.persist()));
      } catch { /* best effort */ }
    })();
  }, []);

  if (!status.offlineReady && route[0] !== 'settings')
    return (
      <>
        <h1 style={{ marginTop: 40 }}>Downloading your books…</h1>
        <p className="muted">This phone is not ready for offline use until the first download finishes. Keep this screen open.</p>
        <StatusPill s={status} online={online} />
        {status.lastError && <div className="err">{status.lastError}</div>}
        <div className="btnrow" style={{ marginTop: 16 }}><button onClick={() => rt.engine.syncOnce({ full: true })}>Try again</button><button className="plain" onClick={() => (location.hash = '/settings')}>Settings</button></div>
      </>
    );

  const eventsSinceBackup = bm ? events.length - bm.count : events.length;
  const backupHandedOff = !!(bm?.method || bm?.confirmed);
  const backupDue = events.length > 0 && (!backupHandedOff || eventsSinceBackup >= 25 || Date.now() - (bm.confirmedAt ?? bm.at) > 7 * 864e5);
  const backupBanner = backupDue ? (
    <div className="banner gold">
      <b>Back up your data</b>
      <span className="small">{!bm || !backupHandedOff ? 'No backup download or share recorded yet.' : `Last backup export ${ago(bm.confirmedAt ?? bm.at)}.`} Keep a copy outside this phone.</span>
      <div><button className="small" onClick={() => (location.hash = '/settings')}>Go to backup</button></div>
    </div>
  ) : null;

  const [a, b] = route;
  let page;
  if (a === 'parties') page = <Parties book={book} rt={rt} />;
  else if (a === 'party' && b) page = <PartyPage id={b} book={book} rt={rt} />;
  else if (a === 'order' && b) page = <OrderPage id={b} book={book} rt={rt} events={events} />;
  else if (a === 'issues') page = <Issues book={book} />;
  else if (a === 'settings') page = <Settings rt={rt} persisted={persisted} onWiped={onWiped} />;
  else if (a === 'about') page = <About />;
  else page = <Home book={book} rt={rt} backupBanner={backupBanner} />;

  const tab = (to: string, ico: IconName, label: string, on: boolean) => <a href={`#${to}`} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}><span className="ico"><Icon name={ico}/></span>{label}</a>;
  const home = !a;

  return (
    <>
      <header className="app-header">
        <Brand />
        <StatusPill s={status} online={online} onClick={() => (location.hash = '/settings')} />
      </header>
      {needRefresh && (
        <div className="banner gold"><b>An update is ready</b><span className="small">Finish what you are doing, then tap Update. Your records stay as they are.</span>
          <div><button className="small" onClick={() => updateServiceWorker(true)}>Update now</button></div></div>
      )}
      <main className="page" key={route.join('/')}>
        {page}
      </main>
      <nav className="tabs" aria-label="Main navigation"><div>{tab('/', 'home', 'Home', home)}{tab('/parties', 'parties', 'Parties', a === 'parties' || a === 'party' || a === 'order')}{tab('/settings', 'settings', 'Settings', a === 'settings' || a === 'about')}</div></nav>
    </>
  );
}
