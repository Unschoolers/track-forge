# Static road geometry reuse

Vehicle step context calculates tangent and normal from immutable compiled road samples. Compute them on first use per sample and reuse frozen vectors from a weakly keyed path cache. This avoids repeated trigonometric normalization and allocation while preserving the original arithmetic, seam wrapping and open endpoint clamping. No dynamic terrain height, support state, branch choice or position is cached.

Road grade is already compiled per sample by the road surface profile; use the compiled sample rather than calculating the same grade again in gradeAt and atSegmentEnd. Geometry changes produce a new compiled path/profile and thus new values. The existing drive/camera turn caches remain unchanged.

Open-end, closed-seam, crossing, rebuilt-path and full replay parity tests protect exact behavior. Benchmark using the same pooled replay workload; performance is not asserted until CI measurements. No tuning or feature flags.
