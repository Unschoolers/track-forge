# Ranked verification load isolation

## In-process admission

Public ranked and owned ghost session creation share two admission slots per Node process. Proof requests use the existing registered proof budget of eight requests per process, with network and account limits. Both proof routes share the existing two replay slots with Cups. All three limits refuse excess work immediately. No request waits in an application queue.

The server checks the authenticated player's stored session and canonical replay fingerprint first. A duplicate with a completed receipt returns it even when both replay slots are busy. For a new claim, the server authorizes the exact revision, reserves a slot, conditionally writes a lease with the observed ETag and verifies the replay. A competing write releases the slot and restarts the read. A refusal before the claim spends no verification attempt. The server releases the slot before checking the lease, committing the signed record and writing the receipt.

Successful proof responses expose rounded milliseconds in `Server-Timing`. The metrics contain no account, session, proof or track identifiers.

| Metric | Scope |
| --- | --- |
| `ranked-auth` | Identity resolution |
| `ranked-ledger` | Session lookup, lease recheck and receipt persistence |
| `ranked-authorize` | Load the authorized track revision |
| `ranked-claim` | Conditional lease write |
| `ranked-verify` | Verifier call, including worker startup and termination |
| `ranked-slot` | Time holding a replay slot, including claim and verification |
| `ranked-save` | Commit the verified result and signed ghost |

A repeated stage accumulates across conditional conflicts. Missing stages did not run. Count the slot total only once. The production reservation fails fast on saturation. Offline simulations can measure waiting for their shared CPU separately from the actual replay.

## Delivery after Submit

A local finish stays private until the player chooses **Submit ranked time**. IndexedDB in the current app installation stores the original controls, public or owned scope, session descriptor and owner before the first upload. A write failure keeps the results screen retryable. An app update waits for the local save only. The store excludes tokens, credentials, account epochs and track files.

Leaving results after saving detaches the view. Delivery continues with the original session. Recovery checks the active account on startup, reconnect, foreground and account changes. A new login for the same owner uses fresh credentials. A receipt from a different run cannot change the visible result.

Temporary capacity, network and service errors schedule up to six staggered retries per delivery cycle. Each waits at least one second or the longer server delay, plus a random 25–100% of the current window (8, 16, 32, 60, 90 and 120 seconds). A pending proof survives the retry budget and can resume on a later lifecycle event. Only a receipt or a definitive ranked failure clears the matching proof. Deleting app storage can erase pending work. Recovery needs the original account and a valid session. The 15-minute claim deadline, three-claim limit and 60-second lease remain in force. A claim in progress at expiry can still finish. Its receipt remains readable until the server prunes the ledger entry.

## Production release gates

- Target warm replay computation and verification worker response p95 <= 100 ms on representative supported inputs, report p99 and worst cases; distinguish cold startup and full HTTP/Cosmos latency. Do not declare success from a straight-course microbenchmark alone.
- Keep production ranked verification disabled until independent compute isolation, host request size/time limits, global admission and cost limits, and a verifier-only circuit breaker are validated. Use a separate function app on independently bounded compute, not just another route on the main app or another app sharing the same saturated plan. Establish an authenticated internal interface and reserve budget for ordinary API traffic.
- Bound concurrency and request rate across instances; retain account quotas and no unbounded queue. Return retryable overload responses; a failed or unavailable verifier must never accept a ghost, award rewards, or block ordinary offline gameplay.
- Load test legitimate and adversarial proofs together with normal API traffic. Measure CPU, memory, Cosmos RU, rejected requests, ordinary API p95/p99 and error rate. Test worker crashes, cold starts, maximum-length valid proofs, complex geometry and circuit breaker behavior.
- A 100 ms objective is not a guarantee for all tracks and devices; do not weaken simulation fidelity, proof validation, or resource limits to reach it. Keep unsupported configurations explicitly unavailable.

No production settings or infrastructure are changed by the in-process admission slice. It reduces overload before the worker boundary but does not guarantee availability during distributed abuse or host-level saturation.

## Bounded warm worker reuse

The initial CI straight-stage baseline (Node 24.22.3, 60 samples per path) measured direct warm p95 15.47 ms and fresh-worker p95 101.88 ms. The worker path is the first optimization target. Keep a maximum of two lazy, single-flight worker slots, with the original memory limits and per-job deadline. No queue or prewarm loop. Idle workers are unreferenced; recycle before accepting the 33rd job, and terminate on timeout, invalid response or infrastructure failure before freeing the slot. A legal proof rejection is not a worker fault. Each job gets its own sequence identity; listeners and timers are removed on settlement. No track cache or verification rules changed. This does not replace independent compute isolation or distributed load protection. No feature flag is introduced.

When several slots are idle, the pool prefers an existing healthy worker with jobs remaining. This avoids waiting for a replacement when an earlier slot has exited or completed 32 jobs. The exhausted slot stays ineligible until it is retired and replaced on demand. A busy worker never accepts a second job.
