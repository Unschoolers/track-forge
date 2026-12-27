# Visual polish: generated environment materials

The four locally bundled 512 × 512 alpha WebP atlases each contain four
256 × 256 cells: water, elevated material, transparent ground patch
and bridge structure. Source is the four separate user-supplied 1536 × 1536 environment sheets,
cropped to usable material regions, resized to the target resolution and
edge-blended offline for the opaque swatches. The ground patches have
irregular feathered alpha masks. All four files total 269,002 bytes.
Some source crops are smaller than 256 px; the final cells are 256 px,
not a claim that each original crop had 256 native pixels.

The shared loader validates dimensions and decodes day/night canvases
once. Generated artwork replaces the earlier procedural water and
gradient/particle ground overlays. Existing base ground artwork remains untouched except for Kids’ Room,
which uses the latest supplied unprinted carpet swatch. Road artwork remains untouched. Meadow retains its existing three smaller decorative
patches plus a new generated patch; Desert and City Port place six
instances of their themed transparent patch. Kids’ Room has no automatic
star placement; the transparent star cell is retained for a future texture
brush. No editor tool or serialized decoration changes in this PR.
Natural patch placement remains stable across lighting. No new collision objects.

The [environment material painter](environment-materials.md) varies wet
banks and shallow water along the shared shoreline. The same water mask
preserves island holes and confines reflections and harbor slicks. Hill
materials distinguish both elevations and share the existing sun direction.

The selected road texture continues across bridge decks. The structure
swatch covers the shoulders. Highlights, joints and pier details identify
timber, sandstone, steel and toy blocks. The launch face follows the
direction of the jump. Editor, race and flyover share bridge geometry.

The race atlas retains its 128 MiB limit. Moving highlights reuse pooled
sprites below roads. Measure cold baking time and driving performance on
physical Android. Reverting the artwork requires no player data migration.
