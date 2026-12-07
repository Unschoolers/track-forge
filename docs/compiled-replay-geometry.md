# Compiled replay geometry cache

The verifier retains at most two successfully validated road paths per bundled module/worker, with a combined raw-content key budget of 2,000,000 UTF-16 code units. Existing control-length, terrain, crossing-work and compiled-path limits remain in force. This is a structural retention limit, not an exact heap-byte measurement; worker memory limits and recycling remain authoritative. No global cache or persisted player data.

The key is the exact export string, with physics-version separation implicit in the immutable loaded bundle. The API still verifies session ownership, revision SHA-256, physics digest and proof controls for every submission. Invalid content is not cached; per-race state, random source, controls and ghosts are always fresh. Stage lap restrictions are checked on hits as well as misses. Cache eviction affects performance only.

CI measures the existing standard, long-concurrent and invalid maximum-tick benchmarks. Compare the same workloads with run 47733291615 (pooled p95 21.46/178.91/232.67 ms). Cache-hit and eviction tests exercise exact identity and complete replay parity. No feature flag. Revert to restore per-request geometry compilation if needed.
