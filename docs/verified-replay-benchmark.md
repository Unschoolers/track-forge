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

## Exact spatial-query optimization

Private authored-course A/B experiment on the packaged verifier (Node 22.16.0, AMD EPYC 9V74): four identical previously captured AI-generated legal input tapes, 5 timed headless replays per car and variant after 3 warmups, interleaved ordering. The private fixture exceeded the existing verifier preview length/cell caps; both experimental copies used the same increased caps solely for measurement. No production limit is raised here. Exact outcome JSON (including every ghost frame, finish tick and integer microseconds) was compared on every run. Median baseline -> candidate: Blue 117.67 -> 89.17 ms; Red 161.19 -> 129.12 ms; Green 135.15 -> 114.43 ms; Yellow 131.22 -> 100.42 ms. This is an exploratory bundle patch measurement, not a rebuilt source benchmark or Azure capacity result. No user track or proof data is committed.

The shared path query seeds a conservative upper bound from an in-window center and prunes candidates only when an absolute axis exceeds it; actual winners still use Math.hypot and original traversal. Terrain distance queries retain one immutable prepared bucket neighborhood per lookup, deduplicate repeated references in first-seen order, and precompute segment deltas and squared lengths with unchanged projection arithmetic. Cache positions, heights, gradients, vehicle state and random state are never retained. Test original scan parity across open/closed windows, exact ties, bucket boundaries, radius changes, degeneracy and cache revisits. Retain existing race/terrain/bridge/recovery parity and AI scenarios; verify rebuild and private replay parity before production acceptance. The 10 ms goal is not met. No physics tuning or verifier admission changes.

## Exact road-contact reuse

Follow-up private experimental bundle A/B, starting from the spatial candidate above. Six timed runs per car/variant after three warmups, interleaved, same four legal tapes and identical experimental track caps. Warm medians (spatial candidate -> terrain + contact candidate): Blue 97.85 -> 78.06 ms, Red 102.48 -> 88.71 ms, Green 94.20 -> 86.07 ms, Yellow 96.52 -> 85.39 ms. All full outcome JSON comparisons passed. These are exploratory local numbers, not guaranteed production latency; sample p95 remains above the 10 ms objective. The source implementation additionally compares numeric keys with Object.is to preserve signed zero distinctions and must be validated against a rebuilt artifact.

The road surface sampler retains one exact planar terrain height/material pair per immutable compiled profile, never a selected deck, grade, or structure decision. The canonical race contact cache holds at most eight observations per weakly keyed immutable race snapshot. It matches x/y/z, route index, grounded and player status, and bypasses caching when previous support is provided. The route window is selected by the existing raceVehicleContext wrapper. No simulation ticks, collision handling, gate checks, recovery or physics parameters are skipped or changed. New regression tests compare independent canonical contact queries, test coordinate changes, grounding, support and race identity, and check terrain sample reuse with distinct road indices. No admission limits changed; no private fixture committed. Device, full CI and rebuilt replay benchmark required before production acceptance.
