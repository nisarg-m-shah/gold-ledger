# Gold Business Accounting Application
## Project context, architecture and implementation specification

**Status:** Pre-development technical specification · **Budget:** ₹0 additional expenditure · **Target:** iPhone and Android · **Owner:** One business user · **Business workflow:** Pending discovery

> This document is the handoff context for an AI coding assistant or developer. It describes what has been agreed, what is proposed, what must be tested, and what must not be invented. Do not start implementing the actual accounting workflow until the owner’s Excel records and operating process have been understood. A technical proof of concept can be built independently.

## 1. Executive summary

Build a private, mobile-first, offline-first accounting application for a friend who runs a gold business and currently maintains accounts in Excel. Excel has become tedious for him. He is not technically comfortable and should not need to operate a server, use a terminal, manually synchronise devices, manage developer certificates, or understand databases. He owns an Android phone and an iPhone, primarily uses the iPhone, and must be able to access the same records on both. He is the only intended user; the earlier idea of selected employees is superseded. The developer is building this as a favour, with no additional money available. AI will assist with development, so language familiarity and coding effort are not the main architecture selection criteria; operational reliability, privacy, cost and maintainability are.

The chosen starting architecture is React + TypeScript + Vite, delivered as an installable Progressive Web App (PWA) on both phones, with IndexedDB (Dexie) for authoritative local working data, Firebase Authentication for one persistent account, Cloud Firestore for encrypted synchronisation, and Firebase Hosting for static application assets. Capacitor is optional future Android packaging, not a requirement. All core accounting operations must work after initial setup without internet; synchronisation occurs when connectivity returns and the app is active. The system cannot synchronise two disconnected devices in real time. This is a local-first application, not a strictly local-only application: encrypted remote copies are proposed to reconcile the cross-device requirement with privacy.

## 2. Context and evolution of decisions

| Earlier consideration | Outcome and rationale |
|---|---|
| Streamlit on localhost | Rejected as primary deployment: Python server lifecycle on phone, iOS restrictions, awkward startup for nontechnical owner. |
| Termux + FastAPI + SQLite | Possible on Android, but unnecessary server management and unsuitable as primary iPhone experience. |
| Android hotspot / dedicated local server | Superseded by single-owner requirement; additional hardware and operational complexity are undesirable. |
| Flutter + Drift + SQLite | Strong native option, but free sustainable iPhone distribution is the blocker, not framework quality. |
| Capacitor + SQLite | Good Android alternative; native iOS signing/distribution still a constraint. |
| React PWA on both devices | Selected: installation via browser, one codebase, offline shell, no paid app store account needed. |
| Firebase | Selected as proposed free cloud transport and authentication provider; requires explicit sync and security design. |
| Supabase | Alternative if relational server queries become necessary; custom offline sync and free-plan lifecycle would need evaluation. |

Free iOS development provisioning typically expires after seven days; a paid Apple Developer Program membership is incompatible with current budget. Neither Flutter nor Capacitor eliminates that native deployment issue. PWA installation does not require native app signing. Do not confuse offline website assets with offline business data, or authentication with encryption.

## 3. Requirements and scope boundaries

### 3.1 Confirmed requirements

- Single owner, two devices, same account and same logical business dataset.
- iPhone is primary; Android is secondary. Both must work without a laptop or external hardware.
- Core functionality offline after first online setup, including reading previously provisioned records, creating and editing supported records, and local reports.
- Automatic eventual synchronisation when connectivity returns and app is active; no manual transfer needed for normal use.
- Persistent login across launches where the platform permits; offline access to an already provisioned device.
- Private financial records; no publicly accessible accounting data.
- Zero additional paid services, hardware, hosting, domain, developer membership or runtime AI APIs.
- Replace or improve the current Excel workflow rather than requiring parallel manual entry forever.
- Nontechnical owner: normal home-screen launch, understandable recovery and minimal ongoing intervention.

### 3.2 Proposed safeguards (not business requirements already confirmed)

- Client-side end-to-end encryption for synced accounting payloads; local encryption and optional biometric/device lock where genuinely supported.
- Transaction history, encrypted independent backups, idempotent synchronisation, conflict resolution and restore testing.
- Local database separate from Firestore's opportunistic cache.
- Import/export of Excel; detailed formats to be determined from actual workbook.
- Accounting logic isolated from UI, explicit schema and migrations, automated tests.

### 3.3 Unknowns / discovery questions

Do not guess whether the business is wholesale, retail, manufacturing, brokerage, refining, job work, or something else. Obtain anonymised copies of actual Excel sheets and walk through real representative orders from start to finish. Establish:

- What an order represents; customer/supplier relationships; order creation, amendments, completion, cancellation, returns and settlement.
- Which columns, sheets, formulas, lookup tables, units, dates, IDs and reports are used; which are manual versus calculated; whether sheets represent years or separate entities.
- Whether gold is customer-owned, business-owned, borrowed, exchanged or held on behalf of others; purity/fineness conventions, gross/net/fine weights, wastage, making charges, rate fixing, stone/non-gold components and rounding rules.
- Whether payments are in INR, gold weight or both; deposits, advances, credit, outstanding balances, partial deliveries, adjustments, expenses, opening balances, reconciliation and historical corrections.
- Whether inventory, supplier ledgers, double-entry bookkeeping, tax/GST invoices, statutory reports or profit/loss are actually needed. Do not claim compliance or implement tax rules without review.
- Volume of orders, history size, attachments, required search filters, languages, reports and export layouts.
- iPhone/Android model, OS/browser versions, storage availability, passcode settings and typical internet frequency.
- Whether the owner accepts ciphertext in a third-party cloud, what metadata exposure is acceptable, and how recovery keys/backups will be kept safe.
- Whether two phones are likely to edit the same order while offline, and acceptable conflict-resolution workflow.

## 4. Architecture and trust boundaries

```mermaid
flowchart TD
  A[iPhone home-screen PWA] --> B[Local domain services]
  C[Android home-screen PWA] --> D[Local domain services]
  B --> E[IndexedDB local records + outbox]
  D --> F[IndexedDB local records + outbox]
  E <-->|Encrypt / decrypt; online sync| G[Firestore encrypted event store]
  F <-->|Encrypt / decrypt; online sync| G
  H[Firebase Auth] --> A
  H --> C
  I[Firebase Hosting: static assets only] --> A
  I --> C
  E --> J[Encrypted independent backup]
  F --> K[Encrypted independent backup]
```

No backend server operated by the owner. No Node/Python process runs on either phone. Build tools run on the developer's computer. Firebase serves static assets, identity and cloud data transport; business logic executes on device. No runtime AI functionality is needed. No cloud functions, paid extensions, SMS authentication, analytics or external CDNs are required for the initial scope. Prefer bundling fonts, icons, scripts and styles into the build.

### 4.1 Technology choices

| Layer | Proposed choice | Reason / caution |
|---|---|---|
| UI | React, TypeScript | Shared app, typed domain boundaries |
| Bundler | Vite | Static output, fast iteration |
| PWA | Web manifest + service worker (e.g. vite-plugin-pwa/Workbox) | Offline app shell; explicit update strategy |
| Local DB | IndexedDB + Dexie | Structured persistent storage, transactions, indexes, migrations |
| Remote | Cloud Firestore | Free-tier transport, account-scoped data |
| Identity | Firebase Auth email/password | One account; persistence; online initial login |
| Crypto | Web Crypto API | Standard primitives, no homemade encryption |
| Hosting | Firebase Hosting on Spark | HTTPS origin, no custom domain required |
| Spreadsheet | SheetJS CE or evaluated equivalent | Local import/export; pin maintained compatible version |
| Tests | Vitest, Playwright, Firebase Emulator Suite | Unit, integration, rules, browser tests; real phones still necessary |
| Source | Git; private repo if hosted | Version control; never commit real business data or keys |

Pin dependencies and lockfile. Verify current compatibility, licenses and official package installation instructions at implementation time. Do not assume a package version in this specification.

### 4.2 Suggested repository layout

```text
src/
  app/                 # startup, routing, lifecycle, dependency wiring
  domain/              # pure entities, commands, rules, calculations
  application/         # use cases, orchestration, repositories interfaces
  infrastructure/
    local/             # Dexie schemas, migrations, atomic writes
    firebase/          # Auth, remote transport, security integration
    sync/              # outbox, pull, apply, conflicts, retries
    crypto/            # key management and encryption
    backup/            # export, restore, validation
    spreadsheet/       # import staging and export
  features/            # UI modules (defined after discovery)
  shared/              # reusable components and utilities
  pwa/                 # manifest, update and connectivity policies
  tests/
firestore.rules
firebase.json
firestore.indexes.json
.env.example
README.md
docs/
```

Keep Firebase SDK out of UI components and pure accounting calculations. Repository and sync transport interfaces should make local testing and future replacement possible. Avoid unnecessary microservices and global state libraries until justified.

## 5. Offline-first design

The local database is the working source of truth for each device. The converged event history is the shared source of truth across devices. Do not render all screens directly from Firestore snapshots or assume its cache holds every historical record. On first provisioning, download the full necessary encrypted dataset (or a validated snapshot plus subsequent events), decrypt and verify it, and materialise local records. Show an explicit setup-complete indicator before promising offline access.

Every supported local mutation must atomically validate input, persist its event, update the local projection and enqueue an outbox entry in one IndexedDB transaction. Perform async cryptographic preparation outside a Dexie transaction where necessary to prevent premature auto-commit. No network dependency inside this transaction. Report success only after local commit. If the transaction fails, no partial record or balance change is allowed.

Service worker caches versioned app shell and bundled static resources; navigation fallback loads cached application. Do not indiscriminately cache Firebase authentication responses, sensitive API responses or decrypted data. Data storage is handled separately. An online first installation is required; subsequent cold starts must work in airplane mode. Use feature detection for navigator.storage.persist(), request it where supported and inspect result. Persistent storage is not a guarantee against clearing, eviction, uninstall, device failure or browser changes.

Connectivity indicators should distinguish: offline, online but not authenticated to cloud, synchronising, up to date, pending changes, failed sync, unresolved conflicts, and backup required. navigator.onLine is only a hint; actual transport success determines sync status. Trigger sync at startup, foreground/visibility return, connectivity change and periodic bounded retries while active. Do not depend on iOS background sync or guarantee work while app is suspended. Keep pending data across app restarts and failed login refresh.

## 6. Synchronisation protocol (proposed implementation)

### 6.1 Why a custom protocol is necessary

Firestore supports offline persistence and automatic syncing, but same-document edits can be last-write-wins. Accounting requires explicit preservation of independent transactions. Use immutable uniquely identified events rather than overwriting a shared balance document. Prefer a small explicit local outbox and Firestore transport; do not maintain two independently authoritative pending-write queues. If SDK persistent cache is enabled, document its role and account-switch handling. Treat server acknowledgement, not merely a local Firestore snapshot, as confirmation of upload.

### 6.2 Conceptual schema (technical, not final business schema)

| Local store | Purpose |
|---|---|
| appMeta | Schema version, dataset ID, setup status, last completed reconciliation |
| events | Immutable events, unique event ID, entity ID, type, payload version, causal/base references |
| outbox | Event ID, encrypted envelope, attempt count, retry state, acknowledgement |
| projections | Materialised domain records/indexes for queries and reports |
| conflicts | Competing changes and resolution state |
| syncState | Remote cursors, checkpoint version, reconciliation metadata |
| backupMeta | Last successful export and verified restore metadata |
| keyMetadata | Wrapped key material, key version; never plaintext recovery secrets |

Remote layout proposal: `/users/{uid}/datasets/{datasetId}/events/{eventId}` and restricted dataset metadata/key envelopes. Use a stable random dataset ID and cryptographically random event IDs (UUID). An encrypted event envelope may contain protocol version, key version, random nonce, ciphertext, event ID and minimal server timestamp. Avoid plaintext customer names, balances, event descriptions and gold values in document paths or fields. Device identifiers and timing metadata may still be observable; minimise and disclose them. Actual types and schema are subject to proof-of-concept review.

### 6.3 Push / pull / apply

1. Validate command and local preconditions; create immutable event with unique ID and relevant base version/causal references.
2. Encrypt event with authenticated encryption, retaining the same envelope for retries.
3. Atomically persist event, projection update and outbox entry.
4. When online and authenticated, attempt upload using stable event ID. Security rules allow create-only immutable events; if an event already exists, verify the existing envelope matches before treating it as acknowledged. A mismatched ID is an integrity failure, not an overwrite opportunity.
5. Mark acknowledged only after server confirmation. Retry transient failures with exponential backoff and jitter; permission errors and crypto failures require explicit handling.
6. Pull remote events in bounded pages or listeners. Use a server-assigned ordering cursor with document-ID tie-breaker and overlap/reconciliation so late arrivals or interrupted pages cannot be skipped. Local device clock is not a reliable global sequence. Do not advance durable cursor before events have been committed locally.
7. Validate envelope, decrypt, validate domain schema, deduplicate by event ID, atomically apply or flag conflict, then advance checkpoint.
8. Rebuild projections from history as needed; compare event sets and deterministic projection invariants during reconciliation. Missing prerequisites must be deferred rather than discarded.

The exact paging/checkpoint algorithm, immutable duplicate acknowledgement handling, ordering and compaction strategy must be proven in tests before production. For small datasets prefer correctness and periodic full ID reconciliation to premature optimisation. Never delete remote event history merely to fit quotas without a verified backup and migration plan.

### 6.4 Conflict policy

| Situation | Policy |
|---|---|
| Two independent payments to one order | Preserve both distinct events; recompute outstanding balance; flag overpayment if business rules require. |
| Same upload retried | Same event ID; idempotent apply, no duplicate payment. |
| Same real payment entered separately | Different IDs cannot prove duplicate; flag possible duplicate for owner review. |
| Both devices edit same field from same base | Detect concurrent versions; no silent overwrite of financial fields. |
| Edit versus cancellation | Flag conflict; apply explicit business resolution rule after discovery. |
| Payment references not-yet-downloaded order | Defer until prerequisite arrives; show sync issue if unresolved. |
| Negative stock or invalid balance after merge | Preserve source events; flag reconciliation exception, do not silently drop data. |
| Corrections | Use compensating/adjustment events or explicit voids with reason; preserve history. |

Do not promise globally enforced uniqueness, stock availability or credit limits while devices are disconnected. Such invariants may require post-sync reconciliation or an online-only action if the owner needs strict enforcement. Make projections deterministic with explicit business rules and ordering/causality; do not use client timestamps as sole conflict resolution.

### 6.5 Worked example

An illustrative order totals ₹50,000, with a ₹10,000 advance. The iPhone records ₹15,000 offline and Android independently records ₹5,000 offline. Before syncing each has incomplete knowledge. After convergence, all three payment events exist exactly once and the remaining balance is ₹20,000. This example is not a confirmed business workflow. If two devices instead edit the order price differently from the same revision, the app must surface the conflict rather than silently pick the latest phone timestamp.

## 7. Authentication, privacy and security

### 7.1 Threat model and promises

Protect against unauthenticated internet users, other Firebase users, accidental cross-account access, exposed database exports, lost locked devices and cloud access to readable accounting payloads. A password is not sufficient protection from a compromised unlocked device, malicious browser extension, malicious application update, XSS, or someone who has obtained the encryption key. End-to-end encryption protects contents from the storage provider under the assumed trustworthy-client model; a compromised hosting/deployment account could serve malicious JavaScript to steal keys. The application must not claim zero knowledge or absolute privacy without an independent security assessment.

Separate these concepts:

- Identity: Firebase Authentication determines which account may access cloud records.
- Authorisation: Firestore rules enforce account/dataset ownership on every request.
- Cryptography: local encryption/decryption controls readability of cloud contents and backups.
- Local unlock: the phone's security and optional app lock protect access on an already enrolled device.
- Recovery: a separate recovery secret or approved device pairing enables decryption after reinstall/loss.

### 7.2 Account and device onboarding

Provision a single email/password account. Prefer creating the account administratively rather than offering public signup; disallow access to all other UIDs through server-side rules. Do not embed the owner's credentials or recovery passphrase in source. The Firebase web configuration is not a secret; rules are the security boundary. Use persistent browser authentication (explicitly set/test browserLocalPersistence in each installed PWA context). Initial sign-in and second-device enrollment require internet. An existing enrolled phone can unlock local data without successful network authentication; cloud operations must stop until valid authentication returns.

Suggested enrollment sequence:

1. Install and open application; sign into the owner's account online.
2. On first device create random dataset identifier and data-encryption key.
3. Create high-entropy recovery secret or use a suitably strong separate recovery passphrase with reviewed key derivation; securely wrap the data key.
4. Verify recovery by decrypting a test envelope; owner stores recovery information independently of phones (e.g., sealed offline copy).
5. Upload only wrapped key material and encrypted data under authorised account.
6. On second device sign in to same account, supply recovery secret or use a reviewed trusted-device pairing flow; fetch, unwrap and validate dataset key.
7. Download history, verify completeness, build projections and confirm offline-ready state.
8. Future launches should not repeatedly require the Firebase password. Local unlock behaviour is a separate decision: favour a device lock and appropriate local key protection, without falsely claiming that a web PIN is equivalent to hardware-backed encryption.

Password resets must not silently change the data key or cause permanent loss. Explicitly test a reset. Provide clearly worded recovery instructions: if both phones and the independent recovery secret are lost, correctly encrypted records may be unrecoverable. A Firebase login by itself must not grant decryption capability if E2EE is enabled.

### 7.3 Cryptographic design requirements

Use platform Web Crypto and vetted implementations; no bespoke algorithms. Proposal subject to review:

- Generate a random 256-bit dataset encryption key using a CSPRNG.
- AES-GCM authenticated encryption with unique random 96-bit nonces for every encryption under a given key; never reuse a nonce for changed plaintext. Preserve original ciphertext on retry.
- Bind protocol version, dataset ID, event ID and key version as canonical additional authenticated data so ciphertext substitution is detected.
- Wrap the dataset key using an independent recovery key. If passphrase-derived, use a reviewed KDF with random salt and calibrated parameters, store parameters/version with envelope, and account for offline guessing attacks. Prefer high-entropy recovery material. Do not hardcode illustrative iteration counts as a security policy.
- Keep plaintext secrets out of logs, analytics, URLs, service worker caches, exports, source control and crash reports. Crypto keys should be non-extractable where compatible with the chosen wrapping/recovery design.
- Decide whether local domain projections must be encrypted at rest inside IndexedDB; if encrypted, plan query/index trade-offs and unlock flow. IndexedDB does not itself promise application-level encryption. A usable offline app will have some locally accessible decrypted working data while unlocked.
- Plan versioned key rotation, new writes using new keys, historical readability, revocation limits and re-enrollment. Revocation of cloud credentials cannot erase an already offline copy or previously copied key.
- Recovery backups must be authenticated and encrypted; use a documented versioned format with integrity checks. Prefer encrypting the complete payload before file export, not merely adding a password prompt to a plaintext file.

Do not make E2EE an afterthought after live data has already been uploaded in plaintext. For the initial POC use synthetic data only; prove crypto roundtrip and recovery before actual deployment. The owner must explicitly consent to third-party storage, metadata exposure and recovery responsibilities before using real data.

### 7.4 Firestore authorisation rules

Default deny. Explicitly allow the single owner's UID only for the intended dataset paths, not merely any authenticated account. Validate allowed fields, protocol version/types/size limits, expected event ID and server timestamp where applicable. Events are create-only; no client updates or deletes. Read/list restricted to owner; no public listing. Wrapped key metadata must have its own constrained rules and carefully defined update policy. The rules cannot validate decrypted business calculations; local domain validation remains necessary. Initial rules sketch (illustrative, deliberately incomplete, not deployable production rules):

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isOwner(uid) {
      return request.auth != null
        && request.auth.uid == uid
        && request.auth.uid == 'REPLACE_WITH_PROVISIONED_OWNER_UID';
    }
    match /users/{uid}/datasets/{datasetId}/events/{eventId} {
      allow read: if isOwner(uid);
      allow create: if isOwner(uid)
        && request.resource.data.eventId == eventId;
      allow update, delete: if false;
    }
    // Add explicit validated dataset/key metadata rules after design review.
    match /{document=**} { allow read, write: if false; }
  }
}
```

Add strict field allowlists, bounds, timestamp and dataset checks before deployment. Test with Emulator Suite for owner, anonymous, other authenticated user, malicious field injection, attempted update/delete and oversized payload. Test deployed rules with synthetic records. Never use permissive test-mode rules with real data. Consider App Check as optional abuse mitigation only after verifying compatibility and cost; it does not replace rules.

### 7.5 Web hardening and operational privacy

Use HTTPS hosting, restrictive Content Security Policy compatible with Firebase endpoints, no unsafe HTML interpolation, no unnecessary remote scripts, no advertising/analytics SDKs, and minimal dependency tree. Lockfile, dependency review, automated vulnerability checks and safe update process. Do not store business files or credentials in Git, AI chats or test fixtures. Anonymise workbook samples before development. Use owner-controlled Firebase/Google account and secure administrator access (MFA where available); developer should not retain ongoing access to readable data. Avoid service-account keys entirely in the client. Do not expose the development server to the public internet.

Sign-out requires a deliberate policy: stop sync and clear local sensitive state/keys only after warning about pending unsynced changes and ensuring backup/recovery, or retain encrypted data under the same account with a lock. Never mix records between accounts. No silent destructive logout. Device removal should revoke future online access as far as available mechanisms permit, but cannot remotely guarantee destruction of offline copies.

## 8. Backups, recovery and portability

Synchronisation is not a backup: accidental changes, corruption or compromised credentials can affect both devices. Keep independent encrypted exports, including unsynced events, wrapped key metadata (as appropriate), schema/protocol version, dataset ID, event IDs and integrity manifest. Ensure a consistent snapshot of local DB; include queued writes; avoid exporting while a transaction is half-applied. Do not store the plaintext encryption key in the backup.

- Provide an explicit backup/export action using a browser-supported file download/share workflow. Test Safari home-screen PWA file saving to Files and Android downloads/sharing; do not assume full File System Access API or automatic filesystem writes on iPhone.
- Remind owner based on elapsed time/number of transactions and show last successful backup, last sync and pending count. A completed browser download action may not prove the file was retained; distinguish generated versus owner-confirmed backup.
- Suggested starting cadence: daily or after important transactions, plus weekly independent copy; confirm burden with owner. Keep multiple versions and at least one copy independent of both phones/Firebase account. Optional encrypted file in existing cloud storage, no new paid service.
- Recovery workflow: import encrypted file, unlock with recovery material, validate version and authenticated integrity, inspect dataset identity and record/event counts, dry-run migration, stage and verify before modifying active data. Never wipe the current dataset just to test restore.
- Merge same-dataset event sets idempotently. Treat a different dataset as separate or reject with clear warning; do not silently combine unrelated books. Offer destructive replacement only with explicit confirmation and pre-restore backup.
- If one phone is lost: provision replacement, download last synced data; recover unsynced data only from surviving independent backup. If browser storage is cleared before unsynced records are backed up, those records may be permanently lost.
- Excel/CSV/PDF exports are for portability and reporting, not necessarily full-fidelity restore formats. Plaintext exports expose sensitive information; clearly label and warn before sharing. Avoid formula injection in CSV/Excel text cells beginning with formula prefixes.

## 9. Accounting and data integrity (pending business discovery)

The technical design must not hardcode assumed retail-jewellery workflow. The following are principles and possible entities, not confirmed schema.

Potential entities: customer, supplier, order, order line, payment, delivery, expense, gold stock movement, adjustment, journal entry, journal line, opening balance and reconciliation statement. Only implement entities justified by the actual workbook and process. If double-entry bookkeeping is required, use balanced journal entries and validated debit/credit rules; if the owner only needs order/weight ledgers, do not introduce unnecessary financial modules. Obtain accountant/business-owner validation of opening balances and rules where relevant.

### 9.1 Numeric representation

- Never use binary floating-point arithmetic for authoritative currency/gold calculations. Use integer minor units or a fixed/arbitrary precision decimal library. Define precision, range and serialization explicitly; JavaScript safe integer limits must be respected. If using BigInt/decimal strings, define canonical JSON serialization rather than relying on JSON.stringify(BigInt).
- INR amounts may use paise; gold may use integer milligrams or another agreed resolution; purity may use exact rational/fineness representation. These units are examples, subject to actual workbook practices.
- Define rounding mode and stage for weights, rate, charges, tax and total; do not round repeatedly in intermediate steps. Store booked rate and relevant calculation inputs; do not retroactively recompute historical transactions using today's rates.
- Store business dates separately from recorded timestamps; use explicit local business timezone (likely Asia/Kolkata, confirm). Device timestamps are for display/audit, not trustworthy global ordering.
- Validate required fields, ranges, permitted signs, units and referential integrity. Do not hide negative balances or fabricate missing records. Define cancellation, refund, adjustment, overpayment and stock reconciliation policies.
- Maintain audit trail, source import references and correction reasons. Avoid destructive hard deletion of accounting history. Local audit events are not legally tamper-proof; do not advertise them as such.

### 9.2 Excel migration plan

1. Obtain anonymised representative workbook with formulas, sheets and sample edge cases; keep original read-only.
2. Inventory columns, data types, derived formulas, merged cells, hidden sheets, date serials (including 1900/1904 date systems), identifiers, units and duplicates.
3. Map explicitly to approved domain schema and business rules. Do not infer blanks as zero, convert unknown dates or silently coerce ambiguous weight units.
4. Import locally into staging with row/sheet provenance and deterministic import fingerprint. Display validation errors and duplicate candidates; no automatic destructive overwrite.
5. Reconcile counts, opening/closing balances, outstanding amounts, gold weights and representative calculations against Excel. Formula cached values may be stale; do not pretend the import library is a complete Excel calculation engine.
6. Dry-run with owner review, then commit atomically where feasible or in resumable, identifiable batches. Make retries idempotent; retain rollback/compensating plan and original file.
7. Run parallel verification with Excel on agreed sample period before making application primary. Export records in useful agreed format. No live financial data in development tools or AI prompts.

## 10. Installation, lifecycle and release process

### iPhone

Deploy static production build to HTTPS. Open URL in Safari, add to Home Screen using Share menu, launch installed app, sign in and provision data. Exact menu wording depends on iOS version. Test in the installed standalone context, not just a Safari tab: storage/session contexts and lifecycle behaviour can differ. Ensure manifest has name, short_name, start_url, scope, standalone display and suitable icons; provide platform icon metadata where needed. Verify app cold-starts offline, including after reboot, not just while page is already open. No recurring provisioning certificate or App Store account is needed for PWA delivery.

### Android

Use same hosted PWA; install via browser's supported installation/add-to-home-screen flow. Test the specific model and browser. Optional future Capacitor APK only if a concrete limitation justifies it; plan SQLite adapter, native signing key retention, update and migration tests. Do not introduce two local storage engines by default. If native packaging is later added, verify web/native Firebase Auth support and explicit persistence behavior; do not assume the PWA plugin works unchanged.

### Deployment checklist

- Use separate emulator/dev and live Firebase environments (separate free projects where available); never point test harness at live business database.
- Create Firebase project on Spark, do not attach billing, enable email/password provider, create owner UID, create Firestore in appropriate available region, configure restrictive rules and hosting. Database location is a consequential choice: verify location availability and data-handling requirements before creating it.
- Pin package versions, run typecheck/lint/tests/build; deploy rules and static assets from a reviewed release. Example commands (adapt to actual repo and versions): `npm ci`, `npm run test`, `npm run build`, `firebase emulators:start`, `firebase deploy --only firestore:rules,hosting`.
- Configure authorised domains, test account provisioning, enforce HTTPS, verify no unexpected external requests. Keep default hosting domain unless justified.
- Do not enable automatic immediate reload during entry/edit or pending migrations. Notify user of available update, finish/save local work, then activate new service worker and reload at safe boundary. Keep prior assets/version compatibility long enough for migration. Test upgrades with unsynced records.
- Use forward-compatible event schema versions and atomic/resumable migrations. If older app receives unsupported data, preserve it and request upgrade rather than dropping it. Maintain release notes and migration instructions.
- Developer can deploy updates remotely; owner may receive them on next online launch. Updates must not clear local data, silently change financial calculations or require reinstall.

## 11. Zero-budget plan and limitations

| Component | Intended cost / approach |
|---|---|
| React, TypeScript, Vite, Dexie, service worker tools | Free/open-source; verify licenses |
| Git, existing laptop, existing AI access | No additional purchase; usage limits apply |
| Firebase Spark | No attached billing; stay within current free quotas |
| Email/password auth | Use supported free tier; avoid paid SMS/phone auth |
| Static hosting / HTTPS | Default Firebase Hosting domain; no paid domain |
| iPhone & Android PWA installation | No native store fees |
| Encrypted backups | Existing storage/manual export; no paid cloud required |
| Monitoring | Local status/logs with no business payloads; free console usage metrics |

Previously discussed Firestore free allowances: 1 GiB stored, 50,000 reads/day, 20,000 writes/day, 20,000 deletes/day, 10 GiB/month outbound transfer; hosting has separate quotas. These are planning references from earlier discussion, not a fresh verification in this document. Verify current Spark plan terms, authentication limits, regions, quotas and hosting transfer limits against official documentation before creating production infrastructure. Do not attach a billing account without explicit owner/developer approval. Quotas may change; free-tier service is not guaranteed indefinitely. If exceeded, sync/hosting may fail or be throttled; local records and queued changes must remain usable after app is installed. Plan measured payload size, bounded incremental reads, pagination, retry backoff, no redundant listeners, no large attachments by default. Firebase document size and security rule constraints must be respected; a whole business database should not live in a single document.

Estimate capacity from measured events per day, ciphertext overhead, index storage, reconnect/read behaviour and two-device pulls. Report actual usage rather than promising an indefinite ₹0 cost. If usage exceeds free limits, assess compaction/checkpoints, archiving, alternative hosting/transport or explicit budget changes; do not silently discard records. Manual encrypted export remains available if remote service unavailable. No recurring purchase requirement is a design target, not a guarantee about third-party future pricing.

## 12. Implementation phases and deliverables

### Phase 0 — Technical feasibility proof (before business requirements)

Build a tiny synthetic order/payment ledger solely to exercise architecture. No production dashboard or speculative business scope. Deliver repository, dependency lockfile, installable PWA manifest/service worker, local DB, sample records, minimal status display, auth emulator, explicit outbox, basic encrypted sync and recovery flow. Deploy a synthetic-data test build on Spark only after rules validated. Test both actual phones. Stop and reconsider architecture if offline iOS lifecycle, reliable storage, security or recovery fails acceptance criteria.

### Phase 1 — Business discovery and specification

Interview owner, inspect anonymised Excel, map real workflow, calculations, data dictionary and reporting needs. Produce approved requirements, example transactions and expected results, migration mapping, domain invariants and acceptance scenarios. Resolve business unknowns, privacy consent and recovery usability. Do not let AI invent rules. UI design follows discovery, not the other way around.

### Phase 2 — Production foundation

Implement app boundaries, production identity/ownership, cryptography and independent backup format, versioned schemas, sync protocol, conflict model, migrations, validation, test fixtures, release and recovery procedures. Use automated tests and actual hardware tests. Review security rules and dependency choices before production. Keep technical POC synthetic; avoid migrating dummy records into actual dataset.

### Phase 3 — Core business functionality

Implement approved workflow in small vertical slices (e.g., customer/order/payment only if required). Each slice includes domain rules, local transactions, events, sync/conflict handling, migrations, tests, accessible mobile interface and export implications. Validate actual gold/INR calculation examples with owner. Add inventory, expenses, ledgers and reports only if confirmed. Do not optimise aesthetics at expense of correct records.

### Phase 4 — Excel migration and reconciliation

Implement staging/import, mapping, dry-run, validation and reconciliation; preserve originals and independent encrypted backup. Run shadow comparisons; resolve every material discrepancy. Obtain explicit owner approval before replacing existing accounting process.

### Phase 5 — Production deployment and handover

Provision owner-controlled account, install both devices, enroll encryption keys, test initial sync, offline operation, updates, pending changes and recovery. Supply a concise owner-facing guide: install/open, unlock, verify sync, export backup, resolve conflict, recover lost device and contact developer. Provide separate developer runbook, repository and release steps. No weekly certificate refresh, terminal commands or manual normal sync for owner.

### Phase 6 — Maintenance

Review quotas, backups, errors, platform/browser updates and dependencies periodically. Re-test on actual devices after significant iOS/Android/browser changes. Preserve backward compatibility and data export. Document any security fixes. There is no ongoing automatic developer monitoring unless separately arranged.

## 13. Test matrix and production acceptance gates

Automate pure rules and database behavior; run browser integration tests against emulator; validate on actual iPhone and Android. Desktop browser emulation is insufficient to prove iOS home-screen PWA storage and lifecycle behavior.

| ID | Scenario | Required result |
|---|---|---|
| P01 | Fresh install both platforms over HTTPS | Installable and standalone; initial setup clearly indicated |
| P02 | First launch without prior setup offline | Clear setup-needed message; no misleading empty accounting dataset |
| P03 | Initial login and device enrollment | Same account and dataset on both; valid key required |
| P04 | Cold launch airplane mode after provisioning | Full local working data and core features available |
| P05 | Reboot phone and launch offline | Committed records and outbox survive |
| P06 | Background/foreground, force close, long offline period | No loss of committed records; pending state honest |
| S01 | Create on iPhone online | Android receives exactly once after opening online |
| S02 | Create on Android offline, reconnect | Event delivered and acknowledged; both converge |
| S03 | Distinct payments offline on both | Both payments retained, deterministic balance |
| S04 | Same-record concurrent edit | Conflict detected, neither change silently lost |
| S05 | Retry after server accepted write but response lost | No duplicate event; original payload verified |
| S06 | Partial upload/pull, app killed mid-sync | Resume safely, no skipped events or corrupt cursor |
| S07 | Out-of-order events / missing dependencies | Deferred and applied correctly once prerequisites arrive |
| S08 | Duplicate transport messages | Idempotent local apply |
| S09 | Device clock ahead/behind | No skipped events or incorrect overwrite due to clock |
| S10 | Network flapping and quota errors | Local writes available, bounded retry, accurate status |
| S11 | Token expiry while offline / revoked credentials | Local policy respected, cloud rejects unauthorised writes, pending records retained |
| S12 | Initial download interrupted | Not marked offline-ready until complete; safely resumes |
| D01 | Inject transaction failure | No partial payment/event/outbox/projection mutation |
| D02 | Decimal arithmetic, rounding, units, boundary values | Exact expected results against approved business cases |
| D03 | Deterministic replay of same event set | Same converged projections/invariants |
| D04 | Schema upgrade with pending outbox | Records preserved, migration validated |
| D05 | Duplicate real-world payment candidates | Review warning where feasible, not automatic financial deletion |
| A01 | Anonymous and unrelated authenticated UID | All protected reads/writes denied |
| A02 | Attempt to edit/delete immutable event | Denied by deployed rules |
| A03 | Malformed envelope, disallowed field, oversize | Rejected by rules or validation |
| A04 | Cloud console inspection | No plaintext accounting payloads or secrets |
| A05 | Modify ciphertext/AAD or wrong key | Authenticated decryption fails safely |
| A06 | Recovery on second device / password reset | Expected unlock, no silent key loss |
| A07 | Logout with pending records | No silent data destruction or cross-account leak |
| B01 | Export with unsynced event | Backup includes full committed local history and pending events |
| B02 | Restore to clean install | Matching counts, values and integrity checks |
| B03 | Wrong recovery secret / corrupt backup | Reject without changing existing data |
| B04 | Restore same-dataset duplicate history | No duplicate payments or events |
| B05 | Lost phone / wiped web storage simulation | Synced data restored; unsynced loss limitation documented |
| U01 | Update service worker while editing | No lost form or committed transaction |
| U02 | Older version receives new event schema | Preserve unsupported event and show actionable upgrade message |
| U03 | User navigates actual installation and backup | Owner completes tasks without developer commands |
| X01 | Workbook import dry-run | Clear errors; no active dataset mutation |
| X02 | Import repeated or interrupted | No duplicate entries; safe resume/rollback |
| X03 | Compare Excel totals / owner examples | All material discrepancies resolved before cutover |

### Release gates

- No known critical security, data-loss, arithmetic or synchronisation defects.
- All applicable above scenarios pass on actual devices using synthetic data; evidence recorded (OS/browser version, build, expected/observed results).
- Approved business rules and migration reconciliation; no outstanding material balance differences.
- Privacy and cloud consent confirmed; recovery secret and independent backup verified by owner.
- Spark plan verified without billing, deployed rules tested, production account controlled by owner.
- Owner can open application, verify save/sync state, perform backup and understand basic failure/recovery instructions.

## 14. Risks and trade-offs

| Risk | Mitigation / residual limitation |
|---|---|
| iOS storage eviction or user clears website data | Persistent storage request, synced copy, independent encrypted backup; unsynced data can still be lost. |
| App suspended in background | Sync on foreground and online activity; no background guarantee. |
| Cloud free quota/policy changes | No billing, local-first operation, efficient queries, portable backup; eventual remote alternative may be needed. |
| Weak authentication or leaked admin credentials | Owner MFA for admin, least privilege, restrictive rules, no public signup access; no absolute security guarantee. |
| Recovery key lost | Independent verified recovery material; cannot recover encrypted contents without valid key. |
| Malicious web release or XSS | Harden deployment and CSP, review dependencies, minimise admin access; encrypted cloud storage alone does not solve client compromise. |
| Offline conflicts | Immutable events, causal metadata, deterministic projections and explicit conflict resolution; globally consistent balances require sync. |
| AI-generated code errors | Small changes, review, tests, real-device proof, no live credentials/data in AI context. |
| Wrong business assumptions | Discovery, anonymised examples, owner/accountant validation before building workflow. |
| Excel import mistakes | Staging, original file retention, exact reconciliation, dry-run and approved migration. |
| Dependence on developer | Owner-controlled accounts, reproducible build, clear runbook, independent export format. |

## 15. Decision log / alternatives if constraints change

1. PWA on both phones is the chosen starting point; do not add Capacitor until a measured Android limitation warrants it.
2. Local Dexie storage + explicit outbox is a proposed engineering choice for reliability, not an assertion that Firebase cache is broken.
3. Encrypted cloud sync is proposed because strict local-only storage conflicts with remote automatic synchronisation; if owner rejects all cloud copies, revisit direct local-network sync or manual encrypted transfer, with loss of seamless remote sync.
4. If the owner accepts paid iOS distribution later, Flutter + SQLite or native app may become attractive; preserve domain/export formats to reduce migration cost.
5. If actual device tests prove PWA storage or usability unsuitable, Android native app can be a zero-cost fallback, but would not alone satisfy preferred iPhone usage. Do not claim every requirement can be satisfied unconditionally.
6. Actual accounting schema, UI, tax/legal requirements, backup cadence, recovery UX and encryption-local-storage trade-off remain unapproved. Technical POC must not prematurely freeze those decisions.

## 16. Instructions for the AI implementing this project

Use this document as the source of project constraints. Start with a technical proof of concept only when explicitly asked to build. Before coding, inspect existing repository if any; do not assume it exists. Propose a small coherent implementation and identify dependency/version choices. Use official documentation for current Firebase, web platform and build tooling behavior. Keep a running decision log and update README with reproducible commands and environment setup. Never claim deployment or tests succeeded unless actually executed. Mark real-device checks as pending until observed.

Do not:

- Invent business requirements, gold rates, purity rules, GST treatment, ledger behavior or Excel columns.
- Add a Python/Node runtime server on the user's phone, paid service, mandatory store membership or runtime AI integration.
- Store passwords, raw keys, real financial data or confidential spreadsheets in source, logs, screenshots or AI prompts.
- Use a permissive Firestore rule, unreviewed crypto implementation, hardcoded recovery key, or plain cloud upload of real records.
- Treat browser cache or cloud sync as an independent backup; claim guaranteed persistence, offline cross-device instant sync or automatic background sync on iOS.
- Resolve financial conflicts by silently discarding changes or mutating a shared total without transaction history.
- Use floating-point money arithmetic or unvalidated imports.
- Build the final UI before the business process is understood.

For each change: document assumptions, implement in small testable increments, run relevant tests, preserve working versions with Git, surface limitations and supply reproduction steps. If tools or real devices are unavailable, provide explicit test instructions instead of claiming verification. Prefer correct and maintainable over clever and overengineered.

## 17. Official references to consult before implementation

These are reference links, not evidence that all current versions/quotas were independently rechecked for this document.

- React: https://react.dev/
- Vite: https://vite.dev/
- Dexie: https://dexie.org/docs/
- IndexedDB: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
- Storage quotas and eviction: https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- WebKit storage policy: https://webkit.org/blog/14403/updates-to-storage-policy/
- Service workers: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
- Web Crypto: https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API
- Firebase pricing: https://firebase.google.com/pricing
- Firestore quotas: https://firebase.google.com/docs/firestore/quotas
- Firestore offline data: https://firebase.google.com/docs/firestore/manage-data/enable-offline
- Firebase Auth persistence: https://firebase.google.com/docs/auth/web/auth-state-persistence
- Firestore security rules: https://firebase.google.com/docs/firestore/security/get-started
- Firebase Emulator Suite: https://firebase.google.com/docs/emulator-suite
- Firebase Hosting: https://firebase.google.com/docs/hosting
- Capacitor (optional): https://capacitorjs.com/docs
- Apple membership comparison: https://developer.apple.com/support/compare-memberships/
- SheetJS CE: https://docs.sheetjs.com/

## 18. Current status and immediate next step

No application code, live Firebase project, production account, deployment or device validation has been created as part of this document. The agreed architecture is feasible in principle, subject to the tests and consent above. The immediate next build task is a minimal synthetic-data PWA technical proof of concept validating installation, offline cold starts, persistent login, encrypted cross-device event sync, conflict behavior and recovery. In parallel, the developer should obtain an anonymised sample workbook and understand the actual business workflow before defining production features.
