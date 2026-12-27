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

This single-image phase provides geometry and timing for the Studio preview. Home uses published layered rigs when available (see below).


## Content Studio rig editor

Open Content Studio, select **Racer rigs**, and tap Change to browse Cup, Winter Legends or saved racer-card illustrations in a searchable thumbnail gallery. Legendary only is enabled initially; toggle it off to access Common and other rarities. The current artwork and any edits remain intact while browsing. Each tile and the selected artwork header show the layered rig status: Published, Local draft, Database draft, Published + draft, No layered rig, or Status unavailable. The owner metadata read checks publication pointers without downloading archives. A published status confirms database publication, not that a custom card has been released or equipped by a player. Bundled publication status is checked against the current artwork hash. Local draft presence is read from device storage; full package validation happens on open. Status refreshes on browsing, batch import, save, publish and discard. **Export Legendary artwork** downloads a ZIP of custom uploaded Legendary racer-card revisions (not bundled cards, Common cards or avatar crops). It includes original PNG/WebP bytes as stored, with an `artwork-manifest.json` associating each filename with its exact artwork ID, revision and rig key. Export reads only; it never saves or publishes content. If an artwork cannot be read, the export fails rather than silently omitting it. The phone-friendly export is limited to 64 MiB. Existing fitted profiles are preselected for the three Phase 1 examples. All other artwork starts with an adjustable template.

- Select a joint by tapping its short code on the artwork or choosing its full name immediately below the zoom toolbar. LE and RE refer to the eyes on the left and right as viewed in the image; E is the single visible eye. Dots have 50% translucent fills; the selected dot has a distinct outline. Drag a joint or use the coordinate sliders.
- Zoom from 100–400% around the selected joint with the +/− controls. Pan moves only the view, Fit restores the full artwork, and selecting a named joint at zoom centers the view on it. Zoom and pan never change the saved rig. Set the visible eye count to omit an occluded eye; eye width and angle tune the blink.
- LB and RB are independent chest anchors, on the left and right of the image. Move them over the visible chest region between neck and hip, then tune **Chest radius** (local mesh influence, confined to the torso) and **Chest movement** (secondary motion strength) separately. Choose zero, one or two chest joints depending on the artwork. A rig saved before chest controls were introduced retains its existing joint placements and receives estimated chest anchors; fit them to your artwork before saving.
- Choose the lean direction, arm movement and prop lift. **Play idle** starts a continuous preview. Tap the artwork or **Tap reaction** to interrupt idle and return to it. Movement intensity can be changed while the preview is running.
- **Save rig** stores a validated, versioned profile in the current browser on this device, keyed by the bundled artwork path or exact uploaded asset revision. Reset returns to the fitted preset or template. A different device or browser does not automatically receive these drafts. Saving never publishes artwork or changes player state.

The preview uses a single WebGL texture and indexed mesh, updates only position data at up to 30 fps, caps the canvas's longest dimension at 720 pixels, and stops when leaving the editor or hiding the document. The stage and skeleton are artwork surfaces with no optical filters. Controls use the shared UI primitives. Neither the main game nor the race renderer starts this preview.

Extreme landmark edits can distort a flat illustration. Play the idle and tap animations before saving. The editor does not create new facial or hand layers or auto-detect joints. The single-image editor continues to use device-local profiles; database publication below applies to layered packages.

Focused tests: `tests/presentation/racerMotion.test.ts`, `tests/presentation/rigEditing.test.ts`, `tests/ui/racerRigSources.test.ts`, `tests/ui/racerRigNavigation.test.ts`, `tests/ui/racerRigEditor.test.ts`. Existing Studio navigation and racer editor tests also cover the affected category integration.


## Layered rig workflow (.wheelrig)

Use existing transparent artwork cutouts; generating new images is optional. The version 1 stored ZIP contains `rig.json`, unchanged `original.webp` or `original.png`, and transparent `layers/*.png` textures. Each mesh has source-pixel placement, a pivot and named joints, normalized texture UVs/triangle indices, optional edited vertex positions, and separate idle/tap angular movement. Layers are drawn back to front, with each parent before its children. The original source key and SHA-256 tie a package to exactly one artwork revision.

1. In **Content Studio → Racer rigs**, choose **Import rig or ZIP**.
   - Pick the full Legendary kit ZIP to save all included .wheelrig files as local drafts in one step. Leave the ZIP intact. The importer checks each rig against the gallery, ignores the kit instructions and tools, and saves new drafts together. Existing drafts stay untouched. The result shows the saved and skipped counts. Open the matching artwork to edit its draft. Nothing is published.
   - The kit must be a stored (uncompressed) ZIP up to 64 MiB with at most 32 entries including directories. Duplicate artwork, a missing gallery revision, invalid layers or a storage failure prevent the batch from being saved. Save unsaved changes to matching artwork first.
   - Pick a single .wheelrig to open its artwork for editing before saving. Each package is limited to 32 MiB and 12 layers. Source revision and checksum, dimensions, layer files and mesh geometry are validated.
2. Choose a layer, then **Move** to drag the layer and its anchors together or **Skeleton** to drag a named joint or pivot. Zoom, pan, fit and **Solo layer** help with precise placement. **Advanced → Edit mesh** lets you drag an intersection on the artwork, with horizontal and vertical sliders for fine tuning. **Undo** and **Redo** keep up to 40 edits for the current session. A drag or slider sweep counts as one edit. Switching artwork clears history.
3. **Animate** starts idle playback. Tap the artwork or **Tap reaction** to test the response. Select a layer for its rotation settings, or choose **Left chest** or **Right chest** for independent idle and tap strength (0–100%). The eight Legendary packages already include these joints (`LB`/`RB` or `leftChest`/`rightChest`). Their optional `motion` values default to 65% idle and 90% tap. The preview deforms a small region of the existing mesh around each anchor, even with torso rotation at zero. No additional artwork is needed. Facial cutouts remain rigid.
4. **Save draft** validates and stores the complete package in IndexedDB in this browser only. A different device cannot see the draft. **Advanced → Export rig** downloads a portable copy. Resetting a layer restores its state at load time. Discarding a local draft leaves the database unchanged.
5. **Publish** asks for confirmation and sends the current edits directly to the owner database. A prior save is optional. Publication retires the loaded local draft only after success, preserving a newer local copy or edits made during the upload. A conflict leaves the edits intact. Export before reloading a newer database revision. The editor prefers a differing local draft on reopen and can still read older database drafts.

The layered preview shares the existing WebGL infrastructure, but uses independent textures and indexed geometry in one context. The preview is capped at 720 px and 30 fps, and stops when the page is hidden or the editor is suspended. The owner-only database route stores an immutable, SHA-256-addressed archive revision tied to the original artwork key and original SHA-256. The existing artwork bytes and each layer are content-addressed within that source's partition and split into individually bounded documents; changing geometry does not duplicate unchanged textures. Revision heads use optimistic concurrency so a stale editor cannot overwrite a newer database revision. Previously deployed clients retain the legacy draft and revision publication operations. Malformed uploads, mismatched artwork and incomplete writes cannot become visible revisions. No new dependencies, player-state changes or racing renderer changes. Artwork separation, texture cleanup and hidden regions still need art review; importing does not spend AI image credits. Facial-expression animation is separate future work.

Focused checks: `tests/ui/racerLayeredRigImporter.test.ts`, `tests/presentation/layeredRigFormat.test.ts`, `tests/presentation/layeredRigEditing.test.ts`, `tests/presentation/layeredRigMotion.test.ts`, `tests/infrastructure/readStoredZip.test.ts`, `tests/infrastructure/layeredRigDraftStore.test.ts`, `tests/ui/racerLayeredRigWorkspace.test.ts`, `tests/ui/racerRigWorkspaceHost.test.ts`, `tests/ui/racerRigCloudClient.test.ts`, `apps/api/tests/admin/racerRigStore.test.ts`, `apps/api/tests/admin/racerRigRoutes.test.ts`.

## Home screen playback

Publishing a layered Legendary rig makes it eligible for Home automatically when that exact owned racer outfit is equipped and visible. No additional player settings or content migration are needed. Home requests only the published revision and checks the source identity and original artwork SHA-256 before replacing the static image visually. Custom artwork resolves through the same released racer revision gate as the collection art URL and requires an explicit Legendary card (not an inherited Common card). Bundled Cup and Winter Legends use the matching source key and hash. The public read-only ZIP endpoints are `GET /trackforge/racer-rig?key=...&sourceSha256=...` and `GET /trackforge/racer-rig/{id}/{revision}/legendary`; missing publications are uncached 404s. Successful public reads are cached for up to 60 seconds. The owner-only editor and local drafts are unchanged.

Idle plays continuously on Home and a tap on the racer triggers its existing reaction without intercepting navigation or dialogue. The original image retains its placement and dialogue geometry. It is shown during position editing, when no published rig exists, if network or validation fails, or when reduced motion is requested. Playback is lazy-loaded, capped at 720 px and 30 fps, pauses while hidden or adjusting placement, and releases resources when Home is left or its artwork changes. It never runs in the race renderer.

Deploy the compatible API before the updated game build. Existing clients continue showing static art. A game or API rollback does not remove published rigs. Device-level appearance, graphics-context recovery and frame rate remain release smoke checks on Android.

Focused checks: `tests/ui/homeRacerRig.test.ts`, `tests/ui/homeRacerMotion.test.ts`, `tests/infrastructure/publishedRacerRig.test.ts`, `tests/presentation/layeredRigPlayback.test.ts`, `tests/presentation/layeredRigPreview.test.ts`, `apps/api/tests/admin/publicRacerRigRoutes.test.ts`.
