# Gold Ledger — Premium UI update

This is an **overlay** for the QR-free, simplified-backup version of Gold Ledger. It is not a fresh install. Extract this ZIP into the existing `gold-ledger` project root, replacing the included files. Keep `.env`, `package.json`, `package-lock.json`, `node_modules`, and the Firebase configuration/rules intact. In particular, this update deliberately leaves the locally audited dependency lockfile untouched.

## Changes
- Deep evergreen, champagne gold and warm ivory visual system, with a matching dark palette when the OS prefers dark mode.
- Responsive dashboard with large outstanding balance, two quick actions, derived order counts, and compact navigable ledger rows.
- New original inline SVG icon set and matching home-screen icons. No external assets, fonts, CDN, analytics or runtime dependencies.
- Updated party and order detail pages, settings, sign-in, recovery, modal sheets, buttons, fields, navigation and status treatments. Reduced-motion preferences respected.
- Existing accounting math, event format, storage, authentication, encryption, synchronization, recovery and backup implementation are unchanged. QR stays removed; the simplified backup flow stays intact.

## Apply and preview
From the existing project directory (adjust the ZIP path if needed):

```sh
unzip -o ~/Downloads/gold-ledger-premium-ui.zip -d .
npm test && npm run build
npm run preview
```

Open the URL shown in the terminal with `?demo=1` appended, e.g. `http://localhost:4173/?demo=1`, in a separate browser profile if desired. Use fictional records only. When you are satisfied with the preview, stop the server with Ctrl+C, then:

```sh
npm test && npm run build && firebase deploy --only hosting --project gold-ledger-977c9
```

If the previous simplified release or single-password Firestore rules have not been deployed, deploy the required rules as well from the correct project configuration. The premium UI itself does not modify them.

## Validation
- TypeScript 5.8.3 (portable local compiler): passed.
- Six direct component-render checks with actual sample-ledger calculations and a fake IndexedDB: passed (empty home, populated home, parties, party details, order amounts and actions, recovery download UI).
- The production Vite build and physical device visual checks were not run in this environment: the supplied TS7/Vite dependencies are Mac-specific, the npm registry is inaccessible, and Chromium navigation is blocked by administrator policy. Re-run the original test suite and production build on your Mac. Inspect the dashboard, order details, sheets, settings and sign-in on both device sizes before deploying.
- Remaining npm audit advisories were intentionally not suppressed or forced through incompatible downgrades. Keep your current cross-spawn fix and review upstream compatible patches separately.
