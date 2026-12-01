# Gold Ledger: Phase 0 proof of concept

Offline-first PWA (React + TypeScript + Vite + Dexie) with an encrypted event-sourced sync layer.
Contains a **guessed** gold-business model (parties, orders, payments) so the owner can react to something real.
Synthetic data only. Spec: `SPEC.md`. Decisions and critique: `docs/DESIGN.md`.

## Try it now (no accounts needed: demo mode)
```bash
npm ci
npm run dev            # http://localhost:5173   (use `npm run build && npm run preview` for the offline/PWA behaviour)
```
1. Create new books → choose a passphrase (12+ characters). Tap **Load sample records**.
2. Open `http://localhost:5173/?device=B` in another tab = a second "phone". Connect it with **Type passphrase** (a laptop has no phone-style camera flow; real QR scanning is for phones: Settings → *Add another phone* on phone 1, *Scan from first phone* on phone 2).
3. Settings → tick *Pretend there is no internet* on both tabs, add payments on each, untick, **Sync now**: both converge.

Demo mode simulates the cloud inside the browser; everything else (IndexedDB, AES-GCM, outbox, projection) is real.

## Checks
```bash
npm run typecheck && npm test          # 46 tests
npx playwright install chromium   # once: downloads the test browser
npm run build && npm run e2e           # real Chromium: install, offline cold start, passphrase + QR join (stub camera), offline payments on 2 phones, backup
```

## Using real Firebase (not yet verified; see DESIGN.md)
One-time developer setup (about 30 minutes):
1. Create a Firebase project on the Spark plan (no billing). Authentication → enable **Email/Password**.
2. Create a Firestore database. Project settings → add a Web app → copy the four config values.
3. `cp .env.example .env`, fill in the four values, `npm run build`.
4. `cd firebase && firebase login && firebase deploy --only firestore:rules,hosting` (set the project with `firebase use <id>`).
5. Test the rules with the emulator first if you can (`firebase emulators:start --only firestore,auth`): own data allowed, other users' data denied, no update/delete, extra fields denied.

Then the **owner registers himself in the app** ("New here? Create an account", his email + a login password, then his passphrase). No UID or password is ever pasted by you.
After he has registered: Firebase console → Authentication → Settings → User actions → turn **off** "Enable create (sign-up)" so strangers cannot make accounts.

## Real-device checklist (record OS/browser version + result; none of this has been run)
- [ ] iPhone Safari → Add to Home Screen → launch from the icon (standalone). Android: install from browser menu.
- [ ] Create books on phone 1 with a passphrase; connect phone 2 by **scanning the QR** (does the camera work inside the installed iPhone app? if not, the typed passphrase is the fallback)
- [ ] Airplane mode → cold start the app (also after a phone reboot) → data present, can add a payment
- [ ] Force-close during offline use → reopen → pending count still right
- [ ] Both phones offline, each adds a payment to the same order → both appear after reconnect
- [ ] Settings shows "protected from cleanup": yes/no? (iOS eviction risk)
- [ ] Make backup file → can he actually find it in Files / Drive? Restore it on a clean install
- [ ] Deploy a new build → "Update ready" banner appears, nothing reloads until he taps it
