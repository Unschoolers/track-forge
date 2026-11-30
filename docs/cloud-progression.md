# Cloud progression preview

The standalone Azure Functions API is in `apps/api`. No Calcul8 changes or runtime dependency. Track Forge remains offline-first and keeps the existing version 3 quest ledger unchanged. This branch does not migrate automatically, replace the garage or enable paid outfits.

## Opt-in Android preview (disabled in normal builds)
Normal builds leave VITE_TRACKFORGE_CLOUD_PREVIEW unset. Explicit Android preview builds set it to 1 and use the fixed production API URL and dedicated Google Web client ID in the native Android resource. The client is authentication-only in Phase 2: it calls /session and refuses inventory writes. The separate server switch TRACKFORGE_AUTH_PREVIEW_ENABLED defaults false and must be explicitly enabled for a controlled sign-in test; keep TRACKFORGE_ENABLED=false. The Android app uses the existing Calcul8 Credential Manager approach. Register io.trackforge.app and the actual signing SHA fingerprint in the existing Google Cloud project. The optional preview appears below Quests on Android only. Web sign-in is not implemented in this slice. Default builds retain the existing offline economy.

In a future inventory phase, sign in, then explicitly import the 16-color inventory and existing paint ownership once. The Track Forge backend returns the existing account for repeated imports. The local data is not erased; the preview does not continuously synchronize or replace it. Progress not independently verified is not migrated. Legacy local saves are unsigned, so cross-account imports cannot be proven legitimate.

Cloud quest claims use server-defined UTC periods, caps, verified progress and random colors. No race or editor event is sent as trusted proof. Server-side replay verification and production synchronization remain release blockers. The server reserves outfit ownership but does not grant or sell outfits.

## Verification gates
Run existing component/domain tests, Android build, configured OAuth sign-in, isolated integration tests of simultaneous migration/claim, and account switching before enabling the feature. Do not use real player data for integration tests. No calls should occur during live driving or editor rendering.

## Production-only backend (disabled)

The existing production Function App is `trackforge-api-prod` in `DefaultResourceGroup-CCAN`. Cosmos account `calcul8te` hosts `trackforge-prod` with a `players` container partitioned by `/userId`, no TTL. The Function App's system-assigned identity has the Cosmos DB Built-in Data Contributor role scoped to `/dbs/trackforge-prod`. Use a singleton CosmosClient with ManagedIdentityCredential; there is no account key fallback. Do not disable account-wide key auth: Calcul8 may still use it.

Set `TRACKFORGE_ENABLED=false` in Azure; all progression routes return the application 404 before authentication, configuration or database I/O. Normal game builds do not set `VITE_TRACKFORGE_CLOUD_PREVIEW=1`. No automatic import or save changes. A disabled deploy may be performed before Google OAuth configuration.

### Deployment

Create a separate user-assigned managed identity for GitHub deployment (`trackforge-github-deploy`), with the exact federated credential subject emitted by GitHub: `repo:Unschoolers@215196292/track-forge@1444844987:environment:azure-prod`, issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`. Grant Website Contributor only on the Track Forge Function App resource (not the resource group or Cosmos). In GitHub create environment `azure-prod`, restrict deployments to main, and add environment variables `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`. These are identifiers, not secrets. No publish profile or long-lived deployment secret is needed.

Run **Deploy Track Forge API (disabled)** manually from main. It builds/tests the API, packages host.json, package manifests, all compiled dist and production dependencies, authenticates by OIDC, explicitly sets the feature off, deploys to Flex Consumption and verifies all five player-facing routes return the expected application-level disabled response using the HTTPS app URL returned by the successful Functions deployment action, including the secure unique regional hostname. Deployment does not provision resources or enable progression. No automatic production deployment on merge; keep the manual gate until activation is reviewed. Never run this workflow as an activation procedure.

Local development can run `npm ci && npm run verify` in apps/api without any Azure credentials. `local.settings.json.example` defaults off; no local credential fallback or automatic production access. Never commit local settings. The deployment also invokes a function-key-protected read-only Cosmos metadata probe and checks unauthenticated requests are rejected. It verifies the players container and /userId partition key, not item read/write permissions. No player items are read or written. Function keys stay in the deployment job.

API uses Google's supported google-auth-library signature verification against cached public certificates, requires the exact Track Forge audience, issuer, expiry and subject. Before enabling production, complete live device sign-in and account switching, rate limiting, account deletion/export, verified activity ingestion and account-specific synchronization. Migration is one-time per account, not verifiable across accounts because legacy data is unsigned.
