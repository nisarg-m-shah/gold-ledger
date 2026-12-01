import type { Envelope, WrappedKey } from '../crypto/crypto';

export type TransportErrorCode = 'offline' | 'auth' | 'permission' | 'quota' | 'transient';
export class TransportError extends Error {
  constructor(readonly code: TransportErrorCode, message: string) {
    super(message);
  }
}

export interface DatasetRecord {
  datasetId: string;
  wrappedKey: WrappedKey;
  createdAt: number;
  recoveryKey?: WrappedKey;
  keyFingerprint?: string;
  revision?: number;
}

export interface PullPage {
  envelopes: Envelope[];
  /** Opaque cursor positioned after the last envelope of this page (null when the page was empty). */
  nextCursor: string | null;
  hasMore: boolean;
}

export type PutResult = 'created' | 'exists-same' | 'exists-different';

/**
 * The only thing the sync engine knows about "the cloud". Implementations: Firebase (production),
 * DemoCloud (shared IndexedDB, for trying the app without any account), MemoryCloud (tests, with fault injection).
 */
export interface Transport {
  getDataset(): Promise<DatasetRecord | null>;
  createDataset(rec: DatasetRecord): Promise<'created' | 'exists'>;
  replaceKeyMetadata(datasetId: string, expectedRevision: number, next: Pick<DatasetRecord, 'wrappedKey' | 'recoveryKey' | 'keyFingerprint'>): Promise<void>;
  /** Create-only. If the id exists, report whether the stored ciphertext is identical. */
  put(datasetId: string, env: Envelope): Promise<PutResult>;
  pull(datasetId: string, cursor: string | null, limit: number): Promise<PullPage>;
  /** Move a saved cursor back a little so late-committing writes can't be skipped (callers dedupe by id). */
  rewind(cursor: string | null): string | null;
}

export interface AuthPort {
  /** Email of the signed-in cloud user, or null when signed out. */
  current(): string | null;
  currentId(): string | null;
  verifyPassword(password: string): Promise<void>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;
  resetPassword(email: string): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  /** Creates a new cloud account and signs in. */
  signUp(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  onChange(cb: (email: string | null) => void): () => void;
  /** Resolves after the persisted session (if any) has been restored. */
  ready(): Promise<void>;
}
