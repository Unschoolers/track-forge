# Cloud progression preview

Branch companion: Calcul8 feature/cloud-progression. Track Forge remains offline-first and keeps the existing version 3 quest ledger unchanged. This branch does not migrate automatically, replace the garage or enable paid outfits.

## Development configuration
Set VITE_TRACKFORGE_CLOUD_PREVIEW=1, VITE_TRACKFORGE_API_URL (HTTPS URL ending in /api), and VITE_TRACKFORGE_GOOGLE_CLIENT_ID (the dedicated Google server/web OAuth client). The Android app uses the existing Calcul8 Credential Manager approach. Register io.trackforge.app and the actual signing SHA fingerprint in the existing Google Cloud project. The optional preview appears below Quests on Android only. Web sign-in is not implemented in this slice. Default builds retain the existing offline economy.

Sign in, then explicitly import the 16-color inventory and existing paint ownership once. The backend returns the existing account for repeated imports. The local data is not erased; the preview does not continuously synchronize or replace it. Progress not independently verified is not migrated. Legacy local saves are unsigned, so cross-account imports cannot be proven legitimate.

Cloud quest claims use server-defined UTC periods, caps, verified progress and random colors. No race or editor event is sent as trusted proof. Server-side replay verification and production synchronization remain release blockers. The server reserves outfit ownership but does not grant or sell outfits.

## Verification gates
Run existing component/domain tests, Android build, configured OAuth sign-in, simultaneous migration/claim against a dev Cosmos account, and account switching before enabling production. No calls should occur during live driving or editor rendering.
