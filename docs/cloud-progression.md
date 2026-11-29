# Cloud progression preview

The standalone Azure Functions API is in `apps/api`. No Calcul8 changes or runtime dependency. Track Forge remains offline-first and keeps the existing version 3 quest ledger unchanged. This branch does not migrate automatically, replace the garage or enable paid outfits.

## Development configuration
Set VITE_TRACKFORGE_CLOUD_PREVIEW=1, VITE_TRACKFORGE_API_URL (HTTPS URL ending in /api), and VITE_TRACKFORGE_GOOGLE_CLIENT_ID (the dedicated Google server/web OAuth client). The Android app uses the existing Calcul8 Credential Manager approach. Register io.trackforge.app and the actual signing SHA fingerprint in the existing Google Cloud project. The optional preview appears below Quests on Android only. Web sign-in is not implemented in this slice. Default builds retain the existing offline economy.

Sign in, then explicitly import the 16-color inventory and existing paint ownership once. The Track Forge backend returns the existing account for repeated imports. The local data is not erased; the preview does not continuously synchronize or replace it. Progress not independently verified is not migrated. Legacy local saves are unsigned, so cross-account imports cannot be proven legitimate.

Cloud quest claims use server-defined UTC periods, caps, verified progress and random colors. No race or editor event is sent as trusted proof. Server-side replay verification and production synchronization remain release blockers. The server reserves outfit ownership but does not grant or sell outfits.

## Verification gates
Run existing component/domain tests, Android build, configured OAuth sign-in, simultaneous migration/claim against a dev Cosmos account, and account switching before enabling production. No calls should occur during live driving or editor rendering.

## Independent backend
Reuse the existing Cosmos account and Google Cloud project, but deploy a separate Azure Function App (same compatible hosting plan if available). Set `TRACKFORGE_ENABLED=false` by default. Provision database `trackforge-dev` or `trackforge` and `players` container partitioned by `/userId`, with no TTL. Configure `COSMOSDB_ENDPOINT`, `COSMOSDB_KEY`, `TRACKFORGE_COSMOS_DATABASE_ID`, `TRACKFORGE_GOOGLE_CLIENT_ID` and `TRACKFORGE_ALLOWED_ORIGINS` on the game API only. Never commit local settings. Prefer a scoped managed identity before production.

From `apps/api`, run `npm ci`, `npm run verify`, copy `local.settings.json.example` to `local.settings.json` and run `npm start` with Azure Functions Core Tools and development storage. Deployment packaging must include `host.json`, the API manifest/lock and the entire compiled `dist` directory; do not publish TypeScript source or local settings. No automatic deployment workflow is added. The API imports the existing quest and paint rules directly; Vite and the API compiler share one source.

API accepts bearer Google ID tokens only for the Track Forge OAuth audience; tokeninfo is a preview-only verification approach. Before production, use a supported local verifier, rate limiting, scoped credentials, account deletion/export, and finish verified activity ingestion and account-specific synchronization. Migration is one-time per account, not verifiable across accounts because legacy data is unsigned.
