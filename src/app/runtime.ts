import { loadSession, type Session } from '../application/book';
import { Ledger } from '../application/ledger';
import { GoldDb, getMeta } from '../infrastructure/local/db';
import { SyncEngine } from '../infrastructure/sync/engine';
import { DexieStore, StoreTransport } from '../infrastructure/sync/storeTransport';
import { TransportError, type AuthPort, type Transport } from '../infrastructure/sync/transport';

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
  currentId() { return this.email ? 'demo' : null; }
  async verifyPassword(_password: string) {}
  async changePassword(_oldPassword: string, _newPassword: string) {}
  async resetPassword(_email: string) { throw new Error('Email reset is not available in demo mode.'); }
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
  const prefix = firebaseConfigured && params.has('demo') ? 'gold-demo-local' : 'gold-local';
  const db = new GoldDb(deviceLabel ? `${prefix}-${deviceLabel}` : prefix);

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
  // Existing local books remain readable offline. Never upload them under another Firebase account.
  const guard = async () => {
    if (s.cloudMode !== 'firebase') return;
    const owner = await getMeta<string>(s.db.appMeta, 'ownerUid');
    if (!owner) throw new TransportError('auth', 'Upgrade these books in Settings to resume cloud sync.');
    if (s.auth.currentId() !== owner) throw new TransportError('auth', 'Sign in to the account that owns these books.');
  };
  const guarded: Transport = {
    ...s.transport,
    async put(id, env) { await guard(); return s.transport.put(id, env); },
    async pull(id, cursor, size) { await guard(); return s.transport.pull(id, cursor, size); },
  };
  const engine = new SyncEngine(s.db, guarded, session.dek, session.datasetId);
  await engine.refreshCounts();
  return { ...s, session, ledger, engine };
}
