# Road decorations

In Tools → Decorate, tap a road section or drag along several. Each stroke is one undo step. A second finger cancels the uncommitted stroke so the player can pan and zoom. Erase in this panel removes only decorations. Props remain individually positioned scenery.

| Group | Choices |
| --- | --- |
| Lines | Crosswalk, arrows, highway lanes, chevrons |
| Edges | Cones on both sides, left or right, or racing curbs |
| City / Details | Bus stop, parking bays, asphalt patches, intersection signals (where declared) |

The active environment and its painted zones define which brush choices are available. An unzoned Cityscape retains the complete legacy kit; on a zoned course its details come from the painted zones. Kids’ Room has no City group. A stale selection is normalized to the first permitted brush, and erase is always available. Old marks remain visible and erasable regardless of the current palette.

Each section has one style. Left, right and forward follow the selected driving direction. The editor skips jumps and overpasses. Converting a decorated section to a structure hides the paint. Returning it to the surface reveals it again unless erased. Intersection masks keep markings clear of actual junctions. Signals are visual only.

## Cone contact

Race uses the same cone effect as Drift for both edges and either single edge. Each live cone replaces its painted stamp. A brush makes it wobble and slide. A harder hit sends it tumbling. The original position returns once the cone has cleared the camera. Editor and map previews keep the painted cones.

The renderer checks nearby cone positions against the moving car body, including rear swing. It ignores airborne cars, raised structures, recovery jumps and ghosts. A spatial grid limits contact checks around the car. WebGL draws nearby cones in batches of up to 256. Canvas reuses a pool of images. Settled cones stop animating. Only the local driver gets sound and vibration. Moving a cone never changes steering, speed, scores, course boundaries or replay data.

## Saved tracks and verification

The optional `TrackPoint.decoration` is attached to the section from this point to the next. A single enum value keeps data proportional to the number of decorated sections. It avoids serializing generated objects, their world positions or camera-dependent drawing instructions. The road surface, course identity, race revision and creator ghost stay intact across cosmetic edits, undo and redo. Unsaved decoration changes still trigger the existing save flow.

The storage decoder and shared import layer restore recognized values by point index after the core decoder validates the complete point array. For signed replies only the verified original supplies artwork. Shared imports read that bounded JSON a second time outside the simulation. The ranked and frozen Cup entry points only use the core decoder. Visual code must stay out of the generated race verifier. Compare its bytes against the base build using the same locked dependencies. A hazard that changes speed, steering or recovery requires deterministic replay support and a separate physics review.

No saved rows are migrated and no export version changes. Older readers ignore the optional value and can drop it on resave. Keep an export before editing a decorated course on an older build. Rolling back the application requires no database downgrade.

## Rendering and tests

The editor picks from the sampled centerline, caching the spatial index per path. The editor, race and flyover build marks from the current authored points and the reusable road ribbon. Geometry cache keys exclude paint. The race renderer creates static batches on road construction, skips offscreen batches, and reuses them while driving. The flyover culls prepared marks against its viewport. Check rotated touch alignment, reversed roads, short approaches, jumps, overpasses, crossings and open finishes.

Run the road decoration persistence and presentation suites alongside editor input, session, flyover and ribbon culling tests. Run the API track and replay tests after rebuilding both validation bundles. Measure on target hardware before making a mobile frame-rate claim.
