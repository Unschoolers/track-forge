# Replay optimization: immutable recovery-safety samples

Follow-up to [the contact cache benchmark](verified-replay-contact-cache.md). The authoritative recovery predicate evaluates road material and overpass clearance at a fixed compiled road sample. The race engine uses it during progress and recovery, even when it already checked the same point earlier. A lazy weak-keyed byte array caches safe and unsafe answers independently for each compiled path; jumps and missing samples still reject before lookup. No timing-gate, checkpoint, vehicle contact, height, position or recovery rule is bypassed. Use the original position-aware road surface projection, not the static centerline sample. Track geometry rebuilds get independent caches. Memory overhead is one byte per sampled point, plus the weak map entry and array object.

## Benchmark

Downloaded the successful Backend verifier artifact for PR #989 (run 49719704890, artifact 16963761291), containing the previous integrated physics optimizations. Node 22.16.0, same four private AI-generated legal proof tapes and original full-result oracle. Identically raised the experimental track admission limits in the two copies (40,000 road units and 8,000 terrain cells) solely to measure the private course. No production limits changed. Initial four-way comparison included an independent larger terrain-neighborhood cache; its gains were less consistent and did not justify the extra retained geometry. Adopt only recovery-safety caching.

Confirmation: 20 timed warm replays per car and variant after three warmups; interleaved order. Every full result matched the original legal replay exactly, including all frames, finishing ticks and microseconds.

| Car | Baseline median ms | Candidate median ms | Baseline p95 ms | Candidate p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Blue | 60.825 | 47.095 | 92.868 | 60.783 |
| Red | 65.844 | 50.540 | 82.791 | 56.814 |
| Green | 62.822 | 51.867 | 91.874 | 63.420 |
| Yellow | 62.382 | 51.153 | 70.353 | 58.980 |

Mean of four medians: 62.97 -> 50.16 ms (-20.3%). Baseline is a rebuilt CI artifact with only experimental caps raised; candidate is an isolated experimental patch of that same artifact. Rebuild the source PR and repeat before release. Local compute only, not Azure or device latency. No user track or proof committed. No change to car handling, AI policies, feature flags or production anti-cheat admission. Ten-millisecond goal remains unmet.

Regression tests exercise the original predicate against authored water, overpasses, jumps and a dry rebuild, check both cached outcomes and malformed indices, and confirm repeated queries do not resample. Retain recovery gate, checkpoint, ramp, water, and deterministic replay tests.
