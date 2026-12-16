# Production Incident Center — Phase 3

Status: partial implementation; not production-ready. Stacked on Phase 2 at the owner's request. Reconcile with the final Phase 2 changes before merging.

## Current evidence and limits

| Source | Current contract | Limit |
| --- | --- | --- |
| Authenticated API | Existing GET /trackforge/admin/health unchanged | Reachability only |
| POST /trackforge/admin/operations/health | Owner-only, no-store; API reachability and independent Cosmos metadata result | Does not prove item reads/writes or all containers healthy |
| Cosmos players metadata | Reuses the protected deployment check; no item reads or writes | Five-second response deadline; one in-flight read per worker; late SDK work may continue until settlement |
| POST /trackforge/admin/incidents/list | Resource-scoped Azure Monitor request observation query; 24h/7d/30d; up to 25 grouped HTTP failures | Standard AppRequests schema only, not yet verified against production; more groups explicitly marked truncated |
| Verifier, rewards, Cup and authentication | No component health observation yet | Do not infer health from reachability or lack of errors |

The existing API route registration and authorization owner are reused. No new package, feature flag, database, role assignment, or game behavior change. New responses expose only bounded metadata and stable failure codes, not provider exception messages.

## Operator configuration — not applied

The incident adapter uses the existing Azure Identity SDK and [resource-scoped Logs Query API](https://learn.microsoft.com/en-us/azure/azure-monitor/logs/api/azure-resource-queries). Set `TRACKFORGE_MONITOR_RESOURCE_ID` only after verifying the exact Application Insights component resource ID and its production isolation. This is a resource locator, not a secret or feature flag. The system-assigned managed identity needs scoped read/query permission for that component and the AppRequests table; verify the least-privilege role against the actual Azure RBAC mode. Do not grant Contributor or subscription-wide access. Review role assignment, query cost, retention and rollback with the operator before making changes.

No browser Azure credentials or arbitrary KQL. Only the fixed query is submitted to the Microsoft endpoint, with a server-owned time range. A ten-second abort signal covers token acquisition and request; no retry and one in-flight query per worker. Verify actual SDK cancellation and query latency. Missing configuration, failed permission, partial response or invalid schema produce unavailable, not zero. The API logs only safe reason codes. Verify live schema against [AppRequests](https://learn.microsoft.com/en-us/azure/azure-monitor/reference/tables/apprequests), URL path and sampling fields before readiness. Shared Application Insights resources require additional approved isolation.

Initial observations cover the exact API paths for reward acceptance/reconciliation and Career start/finish, HTTP 429 and 5xx only. Group by allowlisted operation and HTTP status, not message or player. Display observed sample rows and ItemCount-derived estimates separately; do not interpret last seen as resolved, request counts as affected players, or symptoms as root cause. All current groups have attention severity, not confirmed service-wide incidents. The UI displays the top 25 most recent groups with first/last observation details and the selected window. The mobile reading order is production status and player impact, issues requiring attention, system checks, then collapsed technical diagnostics. The production summary combines independent API reachability, Cosmos metadata and incident-feed results without additional queries. Failed-request estimates cover only the displayed monitored groups, with explicit truncation; affected players are unknown. The incident list uses operator-facing operation names, qualified player-impact descriptions, and an Investigate disclosure containing HTTP codes, samples, timestamps and a suggested next step. Wide layouts put system checks in a secondary evidence rail. Monitoring connection failures have reason-specific guidance. No observed failures is not evidence of healthy services or complete telemetry coverage. Shared Liquid Glass time-window buttons use a single tap, with pressed and loading states; dense evidence uses text, restrained status colors, tabular figures, plain-language HTTP symptoms and native disclosures. Unknown, unavailable and no matching observations are distinct, and the actual query period uses local time. No query result is persisted or cached across owners. Existing Health navigation ID, Overview shortcut and refresh are preserved; new content uses the existing dense surfaces and shared action button.

## Remaining work and acceptance gates

- Verify real production resource isolation, telemetry schema and permissions, query costs and cancellation. Review configuration with the operator.
- Implement actual stage/reason grouping from verified telemetry, component health observations, severity rules, pagination, detail/correlation IDs, and safe diagnostic copy. No invented evidence. Current feed intentionally reports HTTP symptoms only; it does not yet implement full incident detail or stage correlation.
- Add safe correlation to Phase 2 evidence only when the finalized contracts support it.
- Run focused API and DOM tests, standards preflight, complexity, cognitive, lint, frontend and API verification, and real Azure/Pages smoke. Connector-only edits cannot execute these commands; CI and an executable checkout are required before readiness.
- Operator review is required for new Azure configuration or permissions. Deploy additive API first, then Pages. Roll back Pages first, then additive API if necessary. Remove only newly added config/role after dependency review. No production changes have been applied.
