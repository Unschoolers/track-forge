# Race particle presentation

Smoke and dust are a core visual feature. Keep the existing native Phaser
particle pools, fixed-step clock, deterministic domain emissions, and bridge
birth layers. The renderer may extend visual lifetime without changing race
physics or the gameplay random stream.

Medium/High use the same cached 64×64 grayscale cloud sprite for puffs,
with baked irregular lobes and soft shading, deterministic rotation and
slow wind drift for smoke/dust. Tire smoke persists 1.65× as long and dust
1.3× as long, expands quickly then dissipates, with extra growth of 1.1.
The existing sprite size is preserved at birth despite the larger source.
Low uses the same texture but original lifetime, motion and growth.
Water mist, ice powder, wind and debris retain their existing motion/lifetime.
There is no 3D, normal-map shader, extra render target, or per-frame texture
generation. Canvas vector fallback stays unchanged.

Live limits remain 116 puffs, 40 debris, 24 wind across both elevation layers
(180 total, 90 Low). Longer-lived clouds can compete for the same fixed
pool; inspect density during four-car dirt races and sustained drifts.
The additional texture memory is about 15 KiB versus the old 16×16 RGBA puff
texture, not counting mipmaps/driver overhead. Fill-rate cost can grow because
clouds cover more screen pixels even with the same particle count.
Compare Rally and Sandy Beach plus Harbor Grid drifting in Medium/High and
Low per race-performance.md. Record p95/p99, inspect bridge ordering and
readability at race zoom. Actual device timing and visual sign-off pending.

Rollback: revert this PR, no persistent data or physics changes.
