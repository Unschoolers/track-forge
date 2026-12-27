# Race particle presentation

Smoke and dust are a core visual feature. Keep the existing native Phaser
particle pools, deterministic fixed-step domain emissions, and bridge birth
layers. Live particles advance on the fractional race presentation clock,
including between simulation ticks at high refresh, without wall-time drift
on pause. Empty pools are not advanced; repeated display frames of the same
effects descriptor do not rescan emissions. The renderer may extend visual
lifetime without changing race physics or the gameplay random stream.

Medium/High use the same cached 64×64 grayscale cloud sprite for puffs,
with baked irregular lobes and soft shading, deterministic rotation and
slow wind drift for smoke/dust. Tire smoke persists 1.65× as long and dust
1.3× as long, expands quickly then dissipates, with extra growth of 1.1.
The existing sprite size is preserved at birth despite the larger source.
Low uses the same texture but original lifetime, motion and growth.
Water contact emits eight directional droplets and a stationary expanding ripple.
Ice uses expanding powder and occasional bright ice chips. Active player boost
emits a short exhaust puff and a warm spark every six simulation ticks; no
extra gameplay random draws. Sparks represent exhaust backfire, not collisions.
Low keeps original cloud motion and lifetime; water ripples bypass alternate
birth thinning but still obey the pool limit.
There is no 3D, normal-map shader, extra render target, or per-frame texture
generation. Canvas vector fallback draws a ring for ripples and simple circles for other
new particles.

Live limits remain 116 puffs, 20 debris, 20 wind, 12 droplets, 4 ripples and 8
sparks across both elevation layers
(180 total, 90 Low). Longer-lived clouds can compete for the same fixed
pool; inspect density during four-car dirt races and sustained drifts.
The additional texture memory is about 15 KiB versus the old 16×16 RGBA puff
texture, not counting mipmaps/driver overhead. Fill-rate cost can grow because
clouds cover more screen pixels even with the same particle count.
Compare Rally and Sandy Beach plus Harbor Grid drifting in Medium/High and
Low per race-performance.md. Record p95/p99, inspect bridge ordering and
readability at race zoom. Actual device timing and visual sign-off pending.

Rollback: revert this PR, no persistent data or physics changes.
