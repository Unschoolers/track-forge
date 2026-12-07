# Ranked verification load isolation

## In-process admission

The ranked HTTP routes share a two-request, fail-fast bulkhead before authentication, body parsing, Cosmos calls or replay work. OPTIONS, disabled features and invalid methods are handled before admission. A saturated process returns HTTP 429 without a waiting queue; the lease is released on all completed or failed operations. The separate worker cap and worker resource/time limits remain unchanged. The limit is per Node process, not global.

## Production release gates

- Target warm replay computation and verification worker response p95 <= 100 ms on representative supported inputs, report p99 and worst cases; distinguish cold startup and full HTTP/Cosmos latency. Do not declare success from a straight-course microbenchmark alone.
- Keep production ranked verification disabled until independent compute isolation, host request size/time limits, global admission and cost limits, and a verifier-only circuit breaker are validated. Use a separate function app on independently bounded compute, not just another route on the main app or another app sharing the same saturated plan. Establish an authenticated internal interface and reserve budget for ordinary API traffic.
- Bound concurrency and request rate across instances; retain account quotas and no unbounded queue. Return retryable overload responses; a failed or unavailable verifier must never accept a ghost, award rewards, or block ordinary offline gameplay.
- Load test legitimate and adversarial proofs together with normal API traffic. Measure CPU, memory, Cosmos RU, rejected requests, ordinary API p95/p99 and error rate. Test worker crashes, cold starts, maximum-length valid proofs, complex geometry and circuit breaker behavior.
- A 100 ms objective is not a guarantee for all tracks and devices; do not weaken simulation fidelity, proof validation, or resource limits to reach it. Keep unsupported configurations explicitly unavailable.

No production settings or infrastructure are changed by the in-process admission slice. It reduces overload before the worker boundary but does not guarantee availability during distributed abuse or host-level saturation.
