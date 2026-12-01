import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { projectBook, type Book } from '../domain/project';
import type { LedgerEvent } from '../domain/types';
import { getMeta } from '../infrastructure/local/db';
import type { SyncStatus } from '../infrastructure/sync/engine';
import type { Runtime } from './runtime';

export function useEvents(rt: Runtime): LedgerEvent[] {
  const rows = useLiveQuery(() => rt.db.events.toArray(), [rt.db]);
  return useMemo(() => (rows ?? []).map((r) => r.event), [rows]);
}
export function useBook(events: LedgerEvent[]): Book {
  return useMemo(() => projectBook(events), [events]);
}
export function useSyncStatus(rt: Runtime): SyncStatus {
  const [s, setS] = useState(rt.engine.status);
  useEffect(() => { const un = rt.engine.subscribe(setS); return () => { un(); }; }, [rt.engine]);
  // The waiting count must be truthful the instant a record is saved, not only after the next sync attempt.
  const pending = useLiveQuery(() => rt.db.outbox.count(), [rt.db]);
  return pending === undefined ? s : { ...s, pending };
}
export function useBackupMeta(rt: Runtime) {
  return useLiveQuery(() => getMeta<{ at: number; count: number; pending: number; confirmed: boolean; confirmedAt?: number; method?: 'shared' | 'downloaded' }>(rt.db.backupMeta, 'lastExport'), [rt.db]);
}
export function useAuthEmail(rt: Runtime): string | null {
  const [e, setE] = useState(rt.auth.current());
  useEffect(() => { const un = rt.auth.onChange(setE); return () => { un(); }; }, [rt.auth]);
  return e;
}
export function useOnline(): boolean {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const u = () => { setOn(true); }, d = () => { setOn(false); };
    addEventListener('online', u); addEventListener('offline', d);
    return () => { removeEventListener('online', u); removeEventListener('offline', d); };
  }, []);
  return on;
}
export function useHashRoute(): [string[], (to: string) => void] {
  const read = () => (location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean));
  const [r, setR] = useState(read());
  useEffect(() => {
    const h = () => { setR(read()); scrollTo(0, 0); };
    addEventListener('hashchange', h);
    return () => removeEventListener('hashchange', h);
  }, []);
  return [r, (to) => { location.hash = to; }];
}
export const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] ?? '');
