# Verified replay parity and latency baseline

The application integration suite exercises real RaceSession proof capture and the same headless verifier for all four cars on street, dirt and ice, checking exact finish ticks, integer microseconds and finish pose at mixed frame cadence. This is a narrow synthetic stage baseline; it does not establish Android/browser/Node runtime parity or representative complex track performance.

Run from the repository root after installing dependencies:

```sh
npx vitest run tests/application/raceSession.test.ts
npm --prefix apps/api run build
node apps/api/scripts/benchmark-replay.mjs
node apps/api/scripts/benchmark-replay.mjs --enforce
```

The standalone benchmark measures the packaged verifier directly after warmup and the real isolated worker path including new-thread startup and termination. It generates legal proof tapes outside timed intervals, checks exact output outside timed intervals, and reports raw samples, p50/p95/p99/max, car, surface and tick count. The opt-in enforcement command exits nonzero if either aggregate p95 exceeds 100 ms. Do not use the machine-dependent threshold as an ordinary unit-test assertion.

Before activation, extend the corpus to real authored tracks, maximum supported inputs, recovery, ramps, reverse and representative device-captured tapes; measure warm and cold behavior under concurrent normal API traffic. The 100 ms target concerns verification compute/worker response, not the full network and database transaction. Do not weaken proof checks or simulate fewer ticks to meet it. No production gate, physics or tuning changes.
