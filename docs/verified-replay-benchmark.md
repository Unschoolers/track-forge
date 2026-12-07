# Verified replay parity and latency baseline

The application integration suite exercises real RaceSession proof capture and the same headless verifier for all four cars on street, dirt and ice, checking exact finish ticks, integer microseconds and finish pose at mixed frame cadence. This is a narrow synthetic stage baseline; it does not establish Android/browser/Node runtime parity or representative complex track performance.

Run from the repository root after installing dependencies:

```sh
npx vitest run tests/application/raceSession.test.ts
npm --prefix apps/api run build
node apps/api/scripts/benchmark-replay.mjs
node apps/api/scripts/benchmark-replay.mjs --enforce
```

The standalone benchmark measures the packaged verifier directly after warmup and the real isolated worker path including lazy worker startup, reuse and recycling. It generates legal proof tapes outside timed intervals, checks exact output outside timed intervals, and reports raw samples, p50/p95/p99/max, car, surface and tick count. The opt-in enforcement command exits nonzero if any measured latency group p95 exceeds 100 ms. Do not use the machine-dependent threshold as an ordinary unit-test assertion.

Before activation, extend the corpus to real authored tracks, maximum supported inputs, recovery, ramps, reverse and representative device-captured tapes; measure warm and cold behavior under concurrent normal API traffic. The 100 ms target concerns verification compute/worker response, not the full network and database transaction. Do not weaken proof checks or simulate fewer ticks to meet it. No production gate, physics or tuning changes.

## Phase 2 workload expansion

The original 12-case straight-stage corpus remains the comparison baseline. Its initial one-shot worker p95 was 101.88 ms; warm direct p95 was 15.47 ms (Backend run 47731867441). After worker reuse, the same measurements are labeled pooledWorker (including cold starts and recycling). Separate groups exercise two simultaneous legal 12,000-unit mixed-surface stages with 1,500 distant terrain cells, immediate 429 rejection of a third job, and an unfinished maximum-tick proof. Each legal result is compared against the direct verifier; invalid proofs must remain rejected. These synthetic workloads expose scaling and overload costs, but are not substitutes for real authored course and device-captured replay benchmarks. No production traffic or configuration is touched. CI records timings without enforcing machine-dependent latency thresholds; the explicit enforcement command covers every reported group.

## Headless solo simulation

The worker-reuse stress benchmark (Backend run 47733291615) measured pooled standard p95 21.46 ms, long concurrent p95 178.91 ms, and unfinished maximum-tick p95 232.67 ms. The verifier now uses the same fixed-tick engine through a single-directly-controlled-player entry point that omits cosmetic particle/skid updates and camera hints. Physics, authoritative events, progress, recovery and ghost recording remain unchanged. The headless entry rejects AI/rival or uncontrolled inputs because cosmetic RNG consumption must not alter AI outcomes. Client and multiplayer simulation retain full presentation. Exact tick-state/event tests, existing capture parity matrix, and the same stress benchmark verify this optimization. The packaged physics digest changes as with any verifier bundle change. No feature flag or production configuration change.
