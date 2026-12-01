import { loadSession, type Session } from '../application/book';
import { Ledger } from '../application/ledger';
import { GoldDb } from '../infrastructure/local/db';
import { SyncEngine } from '../infrastructure/sync/engine';
import { DexieStore, StoreTransport } from '../infrastructure/sync/storeTransport';
import type { AuthPort, Transport } from '../infrastructure/sync/transport';

export type CloudMode = 'firebase' | 'demo';

export interface Services {
  db: GoldDb;
  auth: AuthPort;
  transport: Transport;
  cloudMode: CloudMode;
  /** Present only in demo mode: lets the Developer tools simulate "no internet". */
  faults: StoreTransport['faults'] | null;
  deviceLabel: string;
}
export interface Runtime extends Services {
  session: Session;
  ledger: Ledger;
  engine: SyncEngine;
}

class DemoAuth implements AuthPort {
  private email: string | null = 'demo@this-browser';
  private cbs = new Set<(e: string | null) => void>();
  current() { return this.email; }
  async ready() {}
  async signIn() { this.set('demo@this-browser'); }
  async signUp() { this.set('demo@this-browser'); }
  async signOut() { this.set(null); }
  onChange(cb: (e: string | null) => void) { this.cbs.add(cb); return () => this.cbs.delete(cb); }
  private set(e: string | null) { this.email = e; this.cbs.forEach((c) => c(e)); }
}

const env = import.meta.env;
export const firebaseConfigured = !!env.VITE_FIREBASE_API_KEY && !!env.VITE_FIREBASE_PROJECT_ID;

export async function createServices(): Promise<Services> {
  const params = new URLSearchParams(location.search);
  // ?device=B opens a second, separate "phone" in the same browser (demo mode) for trying two-phone sync on a laptop.
  const deviceLabel = (params.get('device') ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
  const db = new GoldDb(deviceLabel ? `gold-local-${deviceLabel}` : 'gold-local');

  if (firebaseConfigured && !params.has('demo')) {
    const { createFirebase } = await import('../infrastructure/firebase/firebaseAdapter');
    const { auth, transport } = createFirebase({
      apiKey: env.VITE_FIREBASE_API_KEY ?? '',
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
      projectId: env.VITE_FIREBASE_PROJECT_ID ?? '',
      appId: env.VITE_FIREBASE_APP_ID ?? '',
    });
    return { db, auth, transport, cloudMode: 'firebase', faults: null, deviceLabel };
  }
  const auth = new DemoAuth();
  const transport = new StoreTransport(new DexieStore(), () => auth.current() !== null);
  return { db, auth, transport, cloudMode: 'demo', faults: transport.faults, deviceLabel };
}

export async function buildRuntime(s: Services): Promise<Runtime | null> {
  const session = await loadSession(s.db);
  if (!session) return null;
  const ledger = new Ledger(s.db, session.dek, session.datasetId, session.deviceId);
  const engine = new SyncEngine(s.db, s.transport, session.dek, session.datasetId);
  await engine.refreshCounts();
  return { ...s, session, ledger, engine };
}
