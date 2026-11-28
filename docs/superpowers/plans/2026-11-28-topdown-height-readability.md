# Top-down height readability

Make ground, level-one and level-two terrain easier to distinguish in the
editor and race while keeping the camera overhead. Give road slopes a subtle
cue based on their actual grade. World positions, collision, controls, saved
tracks and the existing elevation model remain authoritative.

1. Expose a reusable visual boundary for the start of the second terrain
   slope. Preserve islands and holes; leave height and hazard sampling unchanged.
2. Use the boundary for upper-level relief and world-aligned, height-sensitive
   shadows, baked into the existing bounded terrain tiles.
3. Shade road surfaces using canonical grade without moving their footprints.
   Keep the result stable when the path direction reverses.
4. Cover level-one compatibility, level-two edges, holes, shadows, road grade,
   and large terrain with component tests, then verify mobile scenes.

Decks spanning valleys remain a separate future bridge feature.
