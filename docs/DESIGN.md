# Historical design notes: spec critique, decisions, assumptions

**Superseded for credentials and device connection:** see the current README. Both phones now sign in with the same email and password, with an emergency recovery key. The earlier QR implementation described below has been removed. Historical testing results are not results for the current revision.

## What problem this actually solves
The owner's Excel works but is tedious on a phone. The value is **fast entry on the phone + an always-correct
running balance per party**, on both his phones, offline. Sync/crypto exist only so he can *trust* it and use two
phones; they are not the product. The prototype therefore puts the business model in front of him (it is a guess he
can correct) and keeps the infrastructure small enough to be maintained by one person.

## Spec critique: what was changed and why
| Spec item | Decision | Reason |
|---|---|---|
| `projections` + `conflicts` tables | **Cut.** Books are derived from the event list on every change. | A few thousand events rebuild in milliseconds; removes a whole class of "projection drifted from history" bugs; D03 (deterministic replay) holds by construction. Revisit only if measured slow. |
| Per-event-type schema | **Replaced by generic `create / set / resolve` events carrying `fields`.** | The owner will ask for new fields. A new field is just a new key: no event migration. |
| Base-revision conflict detection | **`prev` = heads known to the author (a causal DAG), field-level merge.** | Different fields edited on two phones merge automatically; the same field with different values is a visible conflict; `resolve` merges both heads. Never uses clocks. |
| Key protection | **Owner-chosen passphrase, PBKDF2-SHA256 (600k iterations), min 12 chars + common-password checks.** | Owner asked for his own password. Trade-off: a human passphrase can be guessed offline by anyone holding the encrypted cloud data, so strength is enforced at creation. PBKDF2 is what Web Crypto provides; Argon2 would be stronger but needs a WASM dependency (possible later). Never stored; only the wrapped key goes to the cloud. |
| Second phone | **QR pairing from phone 1 (re-enter passphrase, QR shown 90 s, hides when app is backgrounded) + typed-passphrase fallback.** | No typing on the second phone in the normal case. The scanned key is verified against a real cloud event before anything is saved. The QR contains the raw dataset key, so it is only shown after the passphrase is re-entered. |
| Compaction, key rotation, App Check, SheetJS import, Capacitor | **Deferred** (Phase 2/4+). | Not needed to prove the architecture; rules already forbid key updates until rotation is designed. |
| Local at-rest encryption of IndexedDB | **Not done; open decision.** | Device passcode + OS sandbox protect it; encrypting would block indexed queries. The *cloud* copy and backups are encrypted. Must be stated to the owner honestly. |
| Firestore SDK offline persistence | **Off.** Own Dexie outbox is the only queue; reads use `getDocsFromServer`. | The SDK's default cache returns *empty success* when offline and queues hidden writes. Transactions fail offline, which is what we want. |

## Gaps found in the spec (not obvious until you build it)
1. **Immutable events + "already exists" handling.** With create-only rules, a retry of an accepted write is an *update* and is denied. The adapter therefore uses a transaction (read, then create) to tell "exists, identical" from "exists, different".
2. **Pull-side acknowledgement can be fooled.** If a pull treats "I already have this id" as proof the upload succeeded, a *different* ciphertext under the same id would silently clear the outbox. Fixed: compared byte-for-byte, mismatch is blocked and quarantined (test S05b).
3. **`serverTimestamp` ordering can skip a late-committing doc.** Mitigation: pulls restart 5 minutes before the saved cursor and dedupe by id; a "Full re-check" button re-reads everything.
4. **"Pending" must be live.** The waiting count has to update the instant a record is saved, not after the next sync attempt (found by the browser test).
5. **Backup "generated" ≠ "saved".** The app only counts a backup after the owner confirms he saw the file where he put it.
6. **Sign-up.** The owner registers himself in the app (no UID pasted by the developer). Rules isolate each user to `/users/{their uid}`, so even with open sign-up no one can read another user's data; sign-ups are then switched off in the console so strangers cannot consume the free quota. Account login password and book passphrase are deliberately separate secrets.

## Guessed business model (everything the owner should correct)
Parties (customer/supplier) → Orders (one item: gross mg, purity ‰, wastage %, making ₹/g, rate booked) → Payments (cash, or gold valued at a typed rate).
`fine = gross×purity/1000`; `chargeable = fine×(1+wastage)`; `gold = chargeable×rate`; `making = gross×making`; `total = gold+making`.
Single rounding per stage (half away from zero). **No GST, no stock, no expenses, rupee balances only.**
Open questions are listed on the in-app *About this prototype* page.

## Honest limits of what was verified
| Layer | Status |
|---|---|
| Domain maths, projection, conflicts, crypto, passphrase, QR payload round-trip, outbox/sync, backup/restore | 46 automated tests, passing |
| Installable PWA, offline cold start, passphrase rules, QR scan join (camera is **stubbed** with a canvas showing the real QR), offline payments on both phones, backup file | Real Chromium via Playwright (16 checks, passing) against the **demo cloud** |
| Firebase adapter + `firestore.rules` | **Type-checked and built only. Never run against Firebase or the emulator.** |
| iPhone/Android behaviour (home-screen install, **real camera QR scanning inside an installed iOS PWA**, storage eviction, reboot offline, file saving) | **Not tested. Needs real devices** (checklist in README) |
