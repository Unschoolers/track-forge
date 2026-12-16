# Production Incident Center — Phase 3

Status: implementation and regression coverage in PR; production acceptance blocked until real monitoring configuration, live queries and deployed smoke are verified. Phase 2 is merged into main; this branch preserves its final implementation.

## Evidence and coverage

| Source | Current contract | Limit |
| --- | --- | --- |
| Authenticated API | Existing GET /trackforge/admin/health unchanged | Reachability only |
| POST /trackforge/admin/operations/health | Independent read-only Cosmos players metadata probe | Does not prove item reads/writes or all containers healthy |
| POST /trackforge/admin/operations/metrics | Per-operation observed and estimated request/failure counts, sampled p50/p95 latency and last observation | Fixed 24-hour window; no traffic means no data, not healthy |
| POST /trackforge/admin/incidents/list | Resource-scoped 24h/7d/30d observation snapshot; service/severity filters; 25 groups per page | 250-group snapshot cap explicitly qualified; no incident lifecycle |
| POST /trackforge/admin/incidents/detail | Bounded recent occurrence projection, recorded build, timestamp, represented request count, latency and safe operation ID | At most 50 observations; sampling and late ingestion may omit or change evidence |
| Cosmos RU/cost, cross-resource verifier, affected players | Unknown unless supported by verified authorized evidence | Do not infer from request counts, upstream errors or absence of traffic |

The existing owner authorization and exact origin apply to every route. No new package, feature flag, database, role assignment, or reward rule. New responses expose only bounded observations and normalized codes; raw provider errors, account identifiers, tickets, arbitrary logs, and track geometry are excluded.

## Monitoring configuration — operator approval required

The existing Azure Identity SDK queries the [resource-scoped Logs Query API](https://learn.microsoft.com/en-us/azure/azure-monitor/logs/api/azure-resource-queries). Configure `TRACKFORGE_MONITOR_RESOURCE_ID` only after confirming the exact isolated Application Insights component resource ID. It is a resource locator, not a secret or feature flag. The system-assigned managed identity needs scoped query access to Application Insights `requests` and `traces`. The component-scoped endpoint uses the [Application Insights schema](https://learn.microsoft.com/en-us/azure/azure-monitor/app/data-model-complete), not the workspace `AppRequests`/`AppTraces` schema. A production CLI query against `AppRequests` returned SEM0100; the query now projects app-schema fields into the existing internal aliases. A successful portal trace query established that `traces` is available; corrected endpoint queries and managed-identity access still require deployed verification. Ingestion, path shapes, sampling, retention and resource isolation remain unverified. Never grant Contributor or subscription-wide access. Review the actual least-privilege role and cost before applying.

The fixed query selects exact known API paths for reward acceptance/reconciliation, Career start/finish/receipt, authentication/session exchange/refresh and the isolated verifier endpoint if recorded in this resource. HTTP 429 and 5xx only; expected validation, ghost losses and ordinary reward withholding are not incidents. Request telemetry is not proof of lost rewards. The stage/reason marker `TF_OPERATION_FAILURE_V1` emits fixed tokens at existing authoritative failure boundaries; no credentials or user data. Correlation requires a matching OperationId AND immediate request parent ID; ambiguous or absent markers become unknown. Historic failures are not backfilled. A separate verifier resource requires an independently reviewed resource scope; absence of verifier data in the configured resource does not establish its health.

The query groups operation, HTTP code, stage and reason. Degraded denotes throttling or more than one observed failure spanning at least five minutes; isolated failures are informational, not necessarily harmless. No critical/service-wide outage classification is emitted without confirmed evidence. This conservative initial policy requires tuning against actual traffic. Observed rows and ItemCount estimates are separate. Affected players remain unknown. Counts describe a selected observation window, not unresolved tickets; last seen does not mean resolved.

## Limits and interaction

- No arbitrary KQL or browser-issued Azure token. Fixed queries, server-owned time range and validated snapshot references only. A ten-second abort covers token acquisition and query; each independent reader has one in-flight operation per worker. No retries. Missing config, permission failures, partial/malformed responses and timeouts are unavailable, not zero.
- Cosmos metadata: five-second response deadline; one pending read per worker, with no item read/write or initialization. A late SDK read may continue until settlement.
- List snapshots: 60-second reuse per hashed authorization context and time window, shared across filters; maximum 12 in-memory snapshots, each capped at 250 groups. Five-minute snapshot reference lifetime, 25 groups/page, scope-bound cursors. Context change, expiry or worker restart requires refresh; never store bearer tokens. Detail is fetched on demand, max 50 rows. Metrics use an independent 60-second cache with at most 12 authorization contexts. No persistence or shared public proxy cache.
- Production status comes first, followed by impact, issues, system checks and collapsed diagnostics. Summary totals cover the unfiltered bounded snapshot; filters change only the list. Display actual query interval and check timestamps; no global green inferred from silence. Time window buttons reuse Liquid Glass; dense evidence is intentionally non-optical, with responsive service rail and native disclosures.
- Investigate exposes normalized stage/reason, occurrence timeline, trend of returned observations by UTC day, sampled count and version if present. Diagnostic copy excludes private data and reference tokens. Configured Azure link uses the validated resource ID, no query text or credentials. Race Inspector accepts exact player lookup and race ID; Azure operation IDs are not race IDs. No approved player/race correlation exists in current telemetry, so show safe operation ID for manual investigation rather than invent a deep link.

## Production acceptance and rollout

- Confirm monitoring resource and isolation, permissions, table shapes, request URL/trace correlation, actual sampling, latency, retention and costs. Check successful and unavailable paths using authorized non-destructive queries; verify new marker ingestion without manufacturing failures. Record missing metrics and any separately configured verifier resource.
- Review the existing Phase 2 integration, all frontend/API checks, standards, cyclomatic and cognitive complexity, material gate, and targeted DOM/API regression results. Remote connector edits cannot run an executable checkout; CI and deployed mobile/desktop visual verification are required.
- Deploy additive API first, then Pages. Verify owner-only access and real observation windows, pagination, safe copy, no-data and unavailable states. Roll back Pages first; remove only newly added API/config/role after dependency review. No production configuration or permissions have been changed, and no game deployment is requested.
