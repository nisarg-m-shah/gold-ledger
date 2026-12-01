# Gold Ledger: Phase 0 proof of concept — single-password update

Offline-first React/TypeScript/Vite PWA with Dexie and encrypted cloud sync. The accounting model is provisional. The existing parties, orders, gold/cash payments, audit/event projection and mobile UI are retained. Use synthetic records until live security, offline and recovery tests pass.

## Upgrade the existing deployed project

1. Keep a copy of the previous project and export an encrypted backup from any existing books. Do not delete the old passphrase or remove local data yet.
2. Overlay this source ZIP onto the existing `gold-ledger` folder; it intentionally excludes `.env`, `.git`, `node_modules`, `dist`, and deployment caches. Keep the existing `.env` (your Firebase web configuration) and Git history. `firebase.json` stays in the project root.
3. From the project root:

```bash
npm ci                   # if dependencies are already installed and unchanged, optional
npm run typecheck
npm test
npm run build
```

4. Deploy BOTH the rules and hosting, not only hosting. The previous rules rejected `kdf` and `iter` fields and prohibited wrapper updates.

```bash
firebase deploy --only firestore:rules,hosting --project gold-ledger-977c9
```

   This project ID is from the uploaded deployment context; change it if you are testing a different Firebase project. Keep Spark (no billing). No `firebase init` needed.
5. Open the existing URL online and accept the update banner if shown. Existing locally opened books: Settings → **Upgrade to one password**. Enter the existing account password (strong, at least 12 characters) and old encryption passphrase, download the emergency recovery key and save it outside both phones. Existing records, dataset id, outbox, and event encryption key are preserved. Other older devices may need their old passphrase once to reconnect to the same upgraded book. Do not create a new account to migrate existing books.
6. If the account's existing password is too weak, reset it via email to a strong password before upgrading. The old passphrase still opens legacy encryption. For a new account, create email/password, save the automatically generated recovery key, then create books. Normal login on either phone uses only email/password. Recovery-key setup requires only clicking Download recovery key, then continuing; no re-entry or checkbox. The browser cannot verify that the file was actually saved, so keep it somewhere safe outside both phones.

## New accounts, recovery, and password changes

- One strong login password (minimum 12 characters); no separate new passphrase.
- Initial setup generates a random 256-bit book key and independent random 256-bit emergency recovery secret. The owner must download and safely store the recovery secret once. The cloud stores two encrypted wrappers, not either secret or the plaintext book key. The owner signs in on each new device with the same email and password; no pairing or key transfer is needed.
- Settings → **Change password** updates Firebase Auth and rewraps the existing book key. These two services cannot be updated atomically. If interrupted, do not delete data or uninstall the app: use **Recover after password reset** on the connected phone with the current login password, or use the saved emergency key on a new phone after email reset. A failed or interrupted change does not re-encrypt/delete events.
- Existing device after email reset: Settings → **Recover after password reset / replace recovery key**; use the new password. On a fresh device, sign in after resetting by email; choose emergency recovery key (or pair with an existing connected phone) to link the new password. If neither authorised phone nor emergency key is available, encrypted records cannot be recovered by email reset alone.
- An old backup may require its original password/passphrase or its then-current recovery key. Replacing a recovery key does not revoke already exported keys/backups or old cloud snapshots. Keep previous recovery information for historical backups if needed. Keep backups and recovery key separately in private storage.
- Cloud recovery restores only synced events. Unsynced events on a lost phone require an exported backup. For live backup restore, first authenticate and reconnect the existing cloud book, then Settings → Restore file. A completely missing cloud project/book cannot automatically be recreated from a backup in this version; demo mode can open an encrypted backup locally. Do not use demo mode for real records.

## Privacy boundaries

Cloud events are encrypted with AES-GCM; the login password-derived wrapper uses PBKDF2-SHA256 and the random recovery key independently wraps the same book key. Key fingerprint verifies the unwrapped key even for empty books. A strong unique password is vital because a holder of cloud ciphertext can attempt offline guesses. The login password is sent to Firebase Auth, so this is weaker separation from the provider than an independent passphrase. The Firebase administrator cannot directly read the encrypted event contents without key access, but can see account metadata, and the owner must trust the deployed JavaScript. Device IndexedDB retains local plaintext event projections and a usable non-extractable key (with a sealed copy for recovery); this is not protection against someone using the unlocked device or malicious app code. Use device screen lock; cloud sign-out intentionally keeps the local books. Do not share the recovery key. Earlier versions exposed raw book keys via pairing codes; deleting that feature does not revoke a previously copied key. No external analytics or billing are required.

## Try in demo mode

```bash
npm ci
npm run dev
```

Open `http://localhost:5173/?demo=1`, enter a fictional strong password, download the fictional recovery key, then load sample records. Open `http://localhost:5173/?demo=1&device=B` to simulate a second phone; sign in using the same password. Settings → simulate offline on both, add payments, reconnect and sync. Demo mode shares an IndexedDB mock cloud, not real Firebase Auth. `npm run build && npm run preview` is required to test service-worker behaviour. If using a configured project, explicit demo mode now has its own local database namespace to avoid accidental mixing with live books.

## Verification

```bash
npm run typecheck
npm test
npm run build
npx playwright install chromium    # if not already installed
npm run e2e
# Optional isolated rules test: requires Firebase CLI and Java; no real Firebase data is used.
firebase emulators:exec --project demo-gold-ledger-rules --only auth,firestore "node tests/firestore-emulator.mjs"
```

New tests cover password-only login, wrong passwords, emergency recovery, authorised-device re-linking, legacy migration, and encrypted backup recovery. Original business/sync tests retained. Emulator test checks rule isolation, wrapper schema, revision and immutable event restrictions. The native Linux binding for the uploaded Mac Vite/TypeScript toolchain could not be downloaded in the editing environment; independent TypeScript 5.8 checking and seven direct Node smoke checks passed. Full Vitest, Vite, Chromium and emulator tests must still run on the Mac. No changes have been deployed remotely.

## Real-device acceptance checklist

- [ ] On disposable test account, register one password, download and save emergency key, create sample record and sync; cloud console shows encrypted event fields only.
- [ ] Install on iPhone from Safari and Android from Chrome; sign in on both with the same password. Check that no pairing or camera prompt appears and that the same records appear after sync.
- [ ] Airplane mode cold start after phone restart, create records on both phones, reconnect, verify no duplicate or missing payments.
- [ ] Change password in Settings; new phone opens with new password. Old password cannot open the current cloud wrapper.
- [ ] Email reset with existing authorised phone; re-link and sync. Test fresh device recovery using saved emergency key after email reset (do this on a test account).
- [ ] Legacy migration: keep existing book identifier, balances and unsynced outbox; re-open on both phones.
- [ ] Verify other account cannot read owner data; run emulator test. Disable new signups after intended account registered, if available.
- [ ] Export encrypted backup, verify file outside phone, restore while connected to same book; verify old backups before deleting any old recovery information.
- [ ] Deploy an update; accept update banner; local records remain and no re-registration needed.

Original specifications (`SPEC.md`, `docs/DESIGN.md`) are historical; this README supersedes their two-password and nested deployment instructions.

### Device sign-in simplification
Both phones use normal email/password sign-in. QR generation, scanning and raw key export via pairing are removed, including their dependencies and tests. No database schema, key format, encryption or Firestore rule change is required. Existing records and local sessions are retained. If the password is reset, use the emergency recovery key or re-link from an authorised device in Settings before signing in on a new phone.

### Backup export simplification
The backup button downloads or shares the encrypted file directly, with a short status message and no confirmation dialog. The app records the handoff only after the share or download request, not if the share is cancelled. It cannot verify a browser download was actually saved outside the device. The usual seven-day / 25-event reminder now uses the most recent handoff (or a previously confirmed backup). No backup format or database schema changes are needed.
