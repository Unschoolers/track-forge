# Replay optimization: bounded road-contact ring

Follow-up to [verified replay benchmarks](verified-replay-benchmark.md). This supersedes the per-race-snapshot contact-cache ownership described in the earlier phase. A fresh CPU profile of the private experimental packaged verifier after stable dynamics parameters found canonical contact lookup (11.8%), nearest path point (10.4%) and GC (7.7%) among the largest sampled self-time hotspots. A scalar nearest-point loop offered inconsistent gains and was not adopted.

Replace per-tick WeakMap entries with eight reusable slots per weakly keyed immutable compiled road path. The key includes the exact x/y/z, route index, grounded/player status and effective radius argument. Only canonical contacts are cached: previous support cannot affect selection unless it refers to an on-road structure run. Share that condition with the authoritative road-above-vehicle policy. Preserve the full uncached path for raised support, including deck changes, falls and underpasses. Cache neither mutable vehicle objects nor race state, and do not change simulation arithmetic or skip validation. The ring is bounded independently of track length, race count and player count. Different compiled path identities never share entries. Cached contact objects retain their existing readonly contract.

## Exploratory A/B

Node 22.16.0, same private four legal AI input tapes from the earlier study, ten timed interleaved runs per car and variant after three warmups. Both experimental bundles include the earlier spatial/contact/dynamics patches and identically increased preview admission caps. All complete outcome JSON comparisons matched, including finish ticks, integer time and ghost frames. This is an isolated patched-artifact benchmark, not a source rebuild or Azure measurement. No private fixture committed; no production limits raised.

| Car | Baseline median ms | Candidate median ms | Baseline sample p95 ms | Candidate sample p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Blue | 78.28 | 59.03 | 121.22 | 63.25 |
| Red | 103.25 | 65.87 | 120.43 | 85.50 |
| Green | 83.28 | 62.09 | 128.63 | 124.26 |
| Yellow | 89.93 | 65.08 | 159.54 | 79.62 |

Independent remote branch from merged contact phase; the dynamics allocation PR is not required by this source change. Rebuild and measure both integrated changes together before claiming production improvement. Retain all ramp, collision, recovery, AI, multiplayer and deterministic replay gates. Test radius changes, independent paths, support-sensitive bypass, exact input comparisons, cross-tick reuse and eviction. 10 ms goal remains unachieved. No feature flag or physics/AI tuning change.
