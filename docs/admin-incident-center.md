# Production Incident Center — Phase 3

Status: initial backend slice; not production-ready. Stacked on Phase 2 at the owner's request. Reconcile with the final Phase 2 changes before merging.

## Current evidence and limits

| Source | Current contract | Limit |
| --- | --- | --- |
| Authenticated API | Existing GET /trackforge/admin/health unchanged | Reachability only |
| POST /trackforge/admin/operations/health | Owner-only, no-store; API reachability and independent Cosmos metadata result | Does not prove item reads/writes or all containers healthy |
| Cosmos players metadata | Reuses the protected deployment check; no item reads or writes | Five-second response deadline; one in-flight read per worker; late SDK work may continue until settlement |
| Application Insights | Explicitly unavailable | Resource ID, tables, retention, sampling, correlation fields and managed identity rights not verified |
| Verifier, rewards, Cup and authentication | Not yet observed | Do not infer health from reachability or lack of errors |

The existing API route registration and authorization owner are reused. No new package, feature flag, database, role assignment, or game behavior change. New responses expose only bounded metadata and stable failure codes, not provider exception messages. The operations health POST does not accept query text.

## Remaining work and acceptance gates

- Verify monitoring resources and read permissions with the operator; establish fixed server-side query templates and bounded provider access. No arbitrary KQL or browser credentials.
- Add independent incident list/detail endpoints, severity and safe grouping rules, telemetry source freshness, query paging and component-level availability. Confirm sampling limitations and measure cost.
- Build the responsive Incidents & Health page with existing navigation and Liquid Glass actions; retain the Overview shortcut and old health contract.
- Add safe correlation to Phase 2 evidence only when the finalized contracts support it.
- Run focused API and DOM tests, standards preflight, complexity, cognitive, lint, frontend and API verification, and real Azure/Pages smoke. Connector-only edits cannot execute these commands; CI and an executable checkout are required before readiness. Update admin-dashboard.md when the page is integrated.
- Operator review is required for new Azure configuration or permissions. Deploy additive API first, then Pages. Roll back Pages first, then additive API if necessary. No production changes have been applied.
