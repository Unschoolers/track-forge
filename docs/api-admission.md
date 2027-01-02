# API request limits

Every public HTTP registration goes through `registerHttp`. Azure Functions has already accepted the invocation by then. The first check runs before the route handler and before any Cosmos call by the handler. A second check runs when `gamePrincipal` resolves an account. Device session validation or Google identity resolution can still require storage.

## How bursts work

Each traffic group has independent limits in [requestPolicy.ts](../apps/api/src/http/requestPolicy.ts). A bucket starts full and refills continuously at the configured rate. Five consecutive publish requests use a full player's publish bucket. One more is available after 12 seconds. Repeated refusals do not push that deadline back. Normal browsing, cloud sync and driving remain available while that player waits.

| Traffic | Player rate per minute | Immediate player burst | Network rate per minute | Network burst | In flight per process |
| --- | ---: | ---: | ---: | ---: | ---: |
| General game requests | 300 | 120 | 3,000 | 600 | 128 |
| Sign-in and linking | — | — | 120 | 60 | 32 |
| Session refresh and logout | — | — | 600 | 240 | 64 |
| Personal sync reads | 3,000 | 300 | 12,000 | 1,200 | 64 |
| Personal sync uploads | 1,500 | 180 | 6,000 | 600 | 16 |
| Track backup uploads | 30 | 30 | 600 | 120 | 16 |
| Marketplace listing and board reads | 60 | 60 | 1,200 | 240 | 48 |
| Marketplace publishing | 5 | 5 | 120 | 30 | 8 |
| Ranked and owned ghost submissions | 10 | 10 | 240 | 60 | 8 |
| Arcade submissions and staging | 60 | 20 | 300 | 60 | 8 |
| Solo Drift start and finish | 60 | 30 | 300 | 60 | 8 |
| Official Cup attempts, including status | 300 | 120 | 1,200 | 240 | 64 |
| Public artwork | — | — | 6,000 | 1,200 | 96 |
| Admin routes | — | — | 1,200 | 240 | 48 |
| Stripe and Play notifications | — | — | 3,000 | 600 | 64 |

These are initial per-process settings. Set them against observed peaks and bursts, including multiple devices on shared Wi-Fi or a mobile carrier. Only authenticated game requests use the player column. A network uses the same direct Azure `Client-IP` contract as [account creation](authentication-foundation.md). IPv4-mapped addresses share the IPv4 bucket, IPv6 uses a /64 and unknown addresses share a bucket per group. Verify the header on production ingress before introducing another proxy.

## Operational behavior

- The registered route template and HTTP method choose the group. URL parameters, credentials and installation hints never choose a budget. CORS preflights, function-key operations and timers retain their existing paths.
- A new admission denial returns HTTP 429 with a browser-readable `Retry-After` in whole seconds. Existing account, OTP, proof and economy rules still apply. A retry must keep the original proof or operation ID. Never replay a non-idempotent purchase or reward blindly.
- Each process retains at most 16,384 keyed digests each for networks and players. Least recently used entries are evicted. Restart, scale-out and eviction can give a fresh burst. The guard adds no database calls. An in-flight limit protects each group independently, with no pending queue.
- JSON readers preserve the route's existing character count and UTF-8 decoding. Track, sync and Marketplace routes also enforce byte limits. The reader checks declared length and stops at the actual bound even if the header is missing or wrong. Oversize input returns HTTP 413. The Azure host can buffer requests before application code runs.
- The existing two-worker race pool serves ranked, owned and Cup proofs. Ranked and owned submissions [recover receipts and authorize revisions](ranked-verification-isolation.md) before reserving a worker. Only the conditional claim and replay hold a reservation. Session creation has its own two-request limit. The client saves an explicitly submitted proof locally and retries that same proof after transient failures. Official Cup acceptance still precedes execution so an accepted proof can be recovered after the deadline. Arcade and Drift retain their separate two-worker limit.

## Rollout and rollback

Check 429 and 413 rates by route in request telemetry alongside successful saves, verification retries, latency and Cosmos request charges. Compare initial sync on a new device, a busy Cup finish and shared-network sign-in with the previous release. New rate settings have only been exercised with synthetic bursts. Adjust the affected group if normal activity hits a limit. Avoid logging request bodies, tokens, addresses or account identifiers.

Reverting this change restores previous API behavior without a data migration, client update, physics version change or infrastructure provisioning. Distributed floods and Azure invocation costs still need upstream protection and an origin access policy.
