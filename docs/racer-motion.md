# Racer motion previews

Create one player per visible portrait. Supply elapsed milliseconds from the same monotonic clock for samples and taps, starting at zero.

```ts
const player = createRacerMotion(racerRigs['src/assets/avatars/s1-red.webp'])
player.tap(1800)
const xy = player.sample(2000)
```

Draw the indexed triangles using player.indices and player.uv with the original uncropped texture. XY pairs are normalized to the source rectangle with Y increasing downwards. Allow margin for overshoot. Copy the returned array if retaining a frame, since the next sample overwrites it. The six-second idle continues through the reaction. Taps during the 2400 ms reaction return false.

## Fit another pose

1. Map the full artwork to 420 × 560 coordinates by scaling each axis independently. Keep transparent margins.
2. Add the asset path in rig.ts. Mark hip, neck, head, visible eyes (center, horizontal radius and slope), hair, reaching arm and prop or opposite arm. Add up to two chest anchors with local influence radius and movement strength for the secondary garment/torso motion.
3. Choose lean direction, gesture displacement and lift. Keep painted objects close to their original positions. New silhouettes or hidden fingers require separate artwork.
4. Run `npx vitest run tests/presentation/racerMotion.test.ts`. Inspect blinks, overlapping limbs, prop edges and the transition to idle at card size.

This phase provides geometry and timing only. No game renderer is connected. Profile on target devices before enabling in the UI.


## Content Studio rig editor

Open Content Studio, select **Racer rigs**, and tap Change to browse Cup, Winter Legends or saved racer-card illustrations in a searchable thumbnail gallery. Legendary only is enabled initially; toggle it off to access Common and other rarities. The current artwork and any edits remain intact while browsing. **Export Legendary artwork** downloads a ZIP of custom uploaded Legendary racer-card revisions (not bundled cards, Common cards or avatar crops). It includes original PNG/WebP bytes as stored, with an `artwork-manifest.json` associating each filename with its exact artwork ID, revision and rig key. Export reads only; it never saves or publishes content. If an artwork cannot be read, the export fails rather than silently omitting it. The phone-friendly export is limited to 64 MiB. Existing fitted profiles are preselected for the three Phase 1 examples. All other artwork starts with an adjustable template.

- Select a joint by tapping its short code on the artwork or choosing its full name immediately below the zoom toolbar. LE and RE refer to the eyes on the left and right as viewed in the image; E is the single visible eye. Dots have 50% translucent fills; the selected dot has a distinct outline. Drag a joint or use the coordinate sliders.
- Zoom from 100–400% around the selected joint with the +/− controls. Pan moves only the view, Fit restores the full artwork, and selecting a named joint at zoom centers the view on it. Zoom and pan never change the saved rig. Set the visible eye count to omit an occluded eye; eye width and angle tune the blink.
- LB and RB are independent chest anchors, on the left and right of the image. Move them over the visible chest region between neck and hip, then tune **Chest radius** (local mesh influence, confined to the torso) and **Chest movement** (secondary motion strength) separately. Choose zero, one or two chest joints depending on the artwork. A rig saved before chest controls were introduced retains its existing joint placements and receives estimated chest anchors; fit them to your artwork before saving.
- Choose the lean direction, arm movement and prop lift. **Play idle** starts a continuous preview. Tap the artwork or **Tap reaction** to interrupt idle and return to it. Movement intensity can be changed while the preview is running.
- **Save rig** stores a validated, versioned profile in the current browser on this device, keyed by the bundled artwork path or exact uploaded asset revision. Reset returns to the fitted preset or template. A different device or browser does not automatically receive these drafts. Saving never publishes artwork or changes player state.

The preview uses a single WebGL texture and indexed mesh, updates only position data at up to 30 fps, caps the canvas's longest dimension at 720 pixels, and stops when leaving the editor or hiding the document. The stage and skeleton are artwork surfaces with no optical filters. Controls use the shared UI primitives. Neither the main game nor the race renderer starts this preview.

Extreme landmark edits can distort a flat illustration. Play the idle and tap animations before saving. The editor does not create new facial or hand layers or auto-detect joints. In-game animation remains separate work. The single-image editor continues to use device-local profiles; database publication below applies to layered packages.

Focused tests: `tests/presentation/racerMotion.test.ts`, `tests/presentation/rigEditing.test.ts`, `tests/ui/racerRigSources.test.ts`, `tests/ui/racerRigNavigation.test.ts`, `tests/ui/racerRigEditor.test.ts`. Existing Studio navigation and racer editor tests also cover the affected category integration.


## Layered rig workflow (.wheelrig)

Use existing transparent artwork cutouts; generating new images is optional. The version 1 stored ZIP contains `rig.json`, unchanged `original.webp` or `original.png`, and transparent `layers/*.png` textures. Each mesh has source-pixel placement, a pivot and named joints, normalized texture UVs/triangle indices, optional edited vertex positions, and separate idle/tap angular movement. Layers are drawn back to front, with each parent before its children. The original source key and SHA-256 tie a package to exactly one artwork revision. Import one .wheelrig at a time, not the ZIP containing multiple packages.

1. In **Content Studio → Racer rigs**, choose **Import layered rig** and select a package. The gallery selects the matching original artwork automatically. Invalid files, missing images, incorrect sizes, source revision/hash mismatches and folded mesh geometry are rejected. The stored archive is limited to 32 MiB and 12 layers.
2. Select a layer (e.g. Base, Torso, Head or Hair); use **Solo layer** to inspect its cutout alone. Select **Move** to reposition its texture and anchors together, **Joints** to reposition its pivot or individual named joints, or **Mesh** to move a vertex without changing its texture coordinates. Tap or drag points directly, or select by name and use horizontal/vertical percentage sliders. Mesh editing shows the selected vertex and triangle edges rather than obscuring the artwork with every dot. Use the existing zoom, pan and fit controls.
3. Adjust Idle movement and Tap movement independently for the selected layer. **Play idle** starts a continuous preview; tap the artwork or Tap reaction, then return to editing. Each texture moves separately and follows its parent; localized joints can bend flexible meshes. Facial cutouts remain rigid to avoid warping painted eyes and mouths. Separate face/hand expression artwork is not synthesized in this editor.
4. **Save draft** validates and saves the complete layered rig as a private database revision. **Publish** requires the exact saved revision and explicit confirmation. Further editing requires another save before publication. A new draft does not replace the published revision; a successful publish switches the published pointer. Reopening the matching artwork in Content Studio on another device restores the latest database revision. Previously saved device-local layered drafts are recoverable and can be saved to the database; do not silently overwrite an unpublished edit or a newer server draft. **Export rig** downloads the portable edited archive. Reset layer restores that layer to the loaded package's baseline. Removing a legacy local draft does not delete database data. Unreadable or graphics-incompatible artwork displays a diagnostic and can use the original single-image editor.

The layered preview shares the existing WebGL infrastructure, but uses independent textures and indexed geometry in one context. The preview is capped at 720 px and 30 fps, and stops when the page is hidden or the editor is suspended. The owner-only database route stores an immutable, SHA-256-addressed archive revision tied to the original artwork key and original SHA-256. The existing artwork bytes and each layer are content-addressed within that source's partition and split into individually bounded documents; changing geometry does not duplicate unchanged textures. Revision heads use optimistic concurrency so a stale editor cannot overwrite a newer draft. Exact published revisions are retained independently from draft edits. Malformed uploads, mismatched artwork and incomplete writes cannot become visible revisions. No new dependencies, public rig endpoints, player-state changes, APK changes, or racing renderer changes. Artwork separation, texture cleanup and hidden regions still need art review; importing does not spend AI image credits. The game does not read or animate published rigs yet. Facial-expression animation is separate future work.

Focused checks: `tests/presentation/layeredRigFormat.test.ts`, `tests/presentation/layeredRigEditing.test.ts`, `tests/presentation/layeredRigMotion.test.ts`, `tests/infrastructure/readStoredZip.test.ts`, `tests/infrastructure/layeredRigDraftStore.test.ts`, `tests/ui/racerLayeredRigWorkspace.test.ts`, `tests/ui/racerRigWorkspaceHost.test.ts`, `tests/ui/racerRigCloudClient.test.ts`, `apps/api/tests/admin/racerRigStore.test.ts`, `apps/api/tests/admin/racerRigRoutes.test.ts`.

