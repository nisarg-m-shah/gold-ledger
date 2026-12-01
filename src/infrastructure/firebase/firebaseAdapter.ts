import { initializeApp } from 'firebase/app';
import { browserLocalPersistence, createUserWithEmailAndPassword, EmailAuthProvider, reauthenticateWithCredential, updatePassword, sendPasswordResetEmail, indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, type Auth } from 'firebase/auth';
import {
  collection, doc, documentId, getDocsFromServer, getFirestore, limit, orderBy, query, runTransaction, serverTimestamp, startAfter, Timestamp, type Firestore, FirestoreError,
} from 'firebase/firestore';
import type { Envelope } from '../crypto/crypto';
import { TransportError, type AuthPort, type DatasetRecord, type PullPage, type PutResult, type Transport } from '../sync/transport';

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

/** Writes older than this are re-read on every pull so a late-committing write can never be skipped. */
const OVERLAP_SECONDS = 5 * 60;
const TIMEOUT_MS = 20_000;

function withTimeout<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new TransportError('transient', 'Timed out')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function mapError(e: unknown): TransportError {
  if (e instanceof TransportError) return e;
  const code = e instanceof FirestoreError ? e.code : (e as { code?: string })?.code ?? '';
  const msg = e instanceof Error ? e.message : String(e);
  if (code === 'unavailable' || code === 'failed-precondition' && /offline/i.test(msg)) return new TransportError('offline', msg);
  if (code === 'auth/email-already-in-use') return new TransportError('auth', 'That email already has an account. Use Sign in instead.');
  if (code === 'auth/weak-password') return new TransportError('auth', 'Choose a longer login password (at least 6 characters).');
  if (code === 'auth/invalid-email') return new TransportError('auth', 'That email address does not look right.');
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') return new TransportError('auth', 'Email or password is wrong.');
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') return new TransportError('auth', 'New accounts are switched off. Sign in, or ask the developer.');
  if (code === 'auth/network-request-failed') return new TransportError('offline', 'No internet connection.');
  if (code === 'unauthenticated' || code.startsWith('auth/')) return new TransportError('auth', msg);
  if (code === 'permission-denied') return new TransportError('permission', msg);
  if (code === 'resource-exhausted') return new TransportError('quota', msg);
  return new TransportError('transient', msg);
}

export function createFirebase(cfg: FirebaseConfig): { auth: AuthPort; transport: Transport } {
  const app = initializeApp(cfg);
  // Explicit persistence: stay signed in across launches of the installed PWA.
  const fbAuth: Auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  // Default Firestore = in-memory cache only. Our own Dexie outbox is the single authoritative queue.
  const db: Firestore = getFirestore(app);

  let email: string | null = null;
  const listeners = new Set<(e: string | null) => void>();
  const ready = new Promise<void>((resolve) => {
    onAuthStateChanged(fbAuth, (u) => {
      email = u?.email ?? null;
      listeners.forEach((l) => l(email));
      resolve();
    });
  });

  const auth: AuthPort = {
    current: () => email,
    currentId: () => fbAuth.currentUser?.uid ?? null,
    async verifyPassword(password) {
      const user = fbAuth.currentUser;
      if (!user?.email) throw new Error('Sign in first.');
      try { await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password)); } catch (e) { throw mapError(e); }
    },
    async changePassword(oldPassword, newPassword) {
      await auth.verifyPassword(oldPassword);
      const user = fbAuth.currentUser;
      if (!user) throw new Error('Sign in first.');
      try { await updatePassword(user, newPassword); } catch (e) { throw mapError(e); }
    },
    async resetPassword(email) { try { await sendPasswordResetEmail(fbAuth, email); } catch (e) { throw mapError(e); } },
    ready: () => ready,
    async signIn(e, p) {
      try { await signInWithEmailAndPassword(fbAuth, e, p); } catch (err) { throw mapError(err); }
    },
    async signUp(e, p) {
      try { await createUserWithEmailAndPassword(fbAuth, e, p); } catch (err) { throw mapError(err); }
    },
    signOut: () => signOut(fbAuth),
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
  };

  const uid = () => {
    const u = fbAuth.currentUser;
    if (!u) throw new TransportError('auth', 'Not signed in');
    return u.uid;
  };
  const datasets = () => collection(db, 'users', uid(), 'datasets');
  const eventsCol = (datasetId: string) => collection(db, 'users', uid(), 'datasets', datasetId, 'events');

  const transport: Transport = {
    async getDataset() {
      try {
        const snap = await withTimeout(getDocsFromServer(query(datasets(), limit(1))));
        if (snap.empty) return null;
        const d = snap.docs[0].data();
        return { ...d, datasetId: snap.docs[0].id } as DatasetRecord;
      } catch (e) { throw mapError(e); }
    },
    async createDataset(rec) {
      try {
        return await withTimeout(runTransaction(db, async (tx) => {
          const ref = doc(datasets(), rec.datasetId);
          const existing = await tx.get(ref);
          if (existing.exists()) return 'exists' as const;
          tx.set(ref, { ...rec, v: 1 });
          return 'created' as const;
        }, { maxAttempts: 1 }));
      } catch (e) { throw mapError(e); }
    },
    async replaceKeyMetadata(datasetId, expectedRevision, next) {
      try {
        await withTimeout(runTransaction(db, async (tx) => {
          const ref = doc(datasets(), datasetId);
          const snap = await tx.get(ref);
          if (!snap.exists() || (snap.data().revision ?? 0) !== expectedRevision) throw new Error('Security settings changed on another device. Please retry.');
          tx.update(ref, { ...next, revision: expectedRevision + 1 });
        }));
      } catch (e) { throw mapError(e); }
    },
    async put(datasetId, env): Promise<PutResult> {
      try {
        // A transaction fails when offline (instead of queueing hidden writes inside the SDK), and lets us
        // distinguish "already there, identical" from "already there, different" before touching anything.
        return await withTimeout(runTransaction(db, async (tx) => {
          const ref = doc(eventsCol(datasetId), env.id);
          const existing = await tx.get(ref);
          if (existing.exists()) {
            const d = existing.data();
            return d.c === env.c && d.n === env.n ? ('exists-same' as const) : ('exists-different' as const);
          }
          tx.set(ref, { eventId: env.id, v: env.v, kv: env.kv, n: env.n, c: env.c, serverTs: serverTimestamp() });
          return 'created' as const;
        }, { maxAttempts: 2 }));
      } catch (e) { throw mapError(e); }
    },
    async pull(datasetId, cursor, pageSize): Promise<PullPage> {
      try {
        let q = query(eventsCol(datasetId), orderBy('serverTs'), orderBy(documentId()), limit(pageSize + 1));
        if (cursor) {
          const [s, n, ...rest] = cursor.split(':');
          q = query(eventsCol(datasetId), orderBy('serverTs'), orderBy(documentId()), startAfter(new Timestamp(Number(s), Number(n)), rest.join(':')), limit(pageSize + 1));
        }
        // FromServer: offline must FAIL, not silently return an empty cached result.
        const snap = await withTimeout(getDocsFromServer(q));
        const docs = snap.docs.slice(0, pageSize);
        const envelopes: Envelope[] = docs.map((d) => {
          const x = d.data();
          return { v: x.v, kv: x.kv, id: x.eventId, n: x.n, c: x.c };
        });
        const last = docs[docs.length - 1];
        const ts = last?.data().serverTs as Timestamp | undefined;
        return { envelopes, nextCursor: last && ts ? `${ts.seconds}:${ts.nanoseconds}:${last.id}` : null, hasMore: snap.docs.length > pageSize };
      } catch (e) { throw mapError(e); }
    },
    rewind(cursor) {
      if (!cursor) return null;
      const [s, n, ...rest] = cursor.split(':');
      return `${Math.max(0, Number(s) - OVERLAP_SECONDS)}:${n}:${rest.join(':')}`;
    },
  };

  return { auth, transport };
}
