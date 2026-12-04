# Night headlight occlusion

Daytime and editor rendering are unchanged.
In night races on Medium/High WebGL, the player's existing additive headlight
beam is replaced by a clipped textured mesh only when a nearby opponent
blocks it. Low and Canvas retain the original beam images. No player flag.

The mesh reuses the existing beam texture and arrays. Thirty-two strips test
at most three nearby oriented body rectangles in beam-local coordinates.
The original beam reaches each blocker, then stops behind it. Opponent and
lamp lights remain additive and unaffected. Cars on a different bridge
layer or with a height difference of eight world units or more do not block
the beam. This is an approximate planar, hard-edged shadow, not a 3D shadow
map or normal-mapped headlight shader. The current scope excludes trees,
buildings, network rivals, ghost vehicles and lamp occlusion.

No new texture uploads, render targets, per-tile shaders or masks. The
textured mesh uses the native Phaser 4.2 Mesh2D quad batching path; verify
actual batching and frame times, rather than assuming zero cost.
Compare identical City Harbor night runs according to race-performance.md.
Use Low for a fallback, and compare Medium with the previous commit at the
same resolution for a controlled benchmark. Inspect close following,
side-by-side cars, bridges, recovery, rotating camera and race restarts.
No physical-device or GPU captures have been performed yet.

Rollback: revert this PR; no changes to gameplay state or saved formats.
