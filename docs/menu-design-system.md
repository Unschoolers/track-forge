# Menu design system

## Art direction — precision motorsport
Inspired by [Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass), [Apple's Liquid Glass design overview](https://developer.apple.com/documentation/technologyoverviews/liquid-glass) and [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/), not an imitation of iOS. The rejected PR #386 merely rounded existing boxes. The new direction changes the hierarchy:
- Cinematic content (cars, circuit artwork, environment) owns the screen; navigation and functional controls float in a distinct layer.
- Graphite, warm white and restrained orange; environment and vehicle colors belong to content. One decisive primary action, not orange borders everywhere.
- Editorial headlines, readable sentence-case control labels and title-case section headings, tabular numerals for timings. No nested panels for decoration. Circular icon buttons and capsule actions; concentric radii on grouped controls.
- Motion communicates interaction, not ornament. No idle animated glass or device-motion effects.

## Course sections

Race Analysis and the Time Bomb editor share `createSectorNavigation` in `src/ui/components/sectorMap.ts`. The same arrows, interval label and highlighted path follow the driving direction from Start through the checkpoints to Finish. Analysis supplies lap deltas. Time Bomb uses the editor road as its map and supplies a whole-second control for the highlighted interval. Other Arcade objectives use the Props dock. New Track offers Circuit and Point to point. Standard race is selected by default. Guests and registered players can select Drift on either route. Arcade authors can also choose a mini-game under Point to point. Drift opens the parking lot with drawing tools and a time limit. Save As reuses the picker for regular tracks and mini-games only. Arcade tracks keep their route fixed in the editor menu, including legacy circuits. Save updates their private Studio draft.

Choose a Track and Creator Workshop share one grid and a single **All / Races / Drift** control. Search is in the header. More filters groups source and environment with race tags and ghost duration. Drift hides race-only controls and offers My tracks and Practice. The skidding car and Drift label distinguish these tiles even without color. A tile opens Solo setup in Choose a Track and the editor in Creator Workshop. Nearby and Cup selection stay separate.

Solo Drift uses the same responsive race preparation dashboard, artwork panel, car picker, allocation meters and Tune/Appearance action group. Drift supplies its four saved tuning attributes, equipped cosmetics and a read-only map fitted to the cones rather than the ordinary race flyover. The shared Race mastery panel shows each earned Solo objective above the map, with the skill goal for this course, the next target for the selected car and progress across four cars. A badge marks each car with a verified Solo finish. The heading retains any higher Cup rank. The Race star reveal and XP summary appear only after server confirmation and respect reduced motion. Keep the selected setup’s local best below the car actions. The Drift HUD compares banked points with the local ghost at the same moment. Verification updates the result in place so Retry and Setup keep focus. The shared Lighting & Weather controls follow, above the primary Start run action. These settings are visual only. The race summary uses the chosen car’s artwork, the score or DNF, the comparison with the previous best and the shared Retry and Setup actions. New Drift tracks, Workshop selections and Edit course enter the full Phaser `EditorScene`. Reuse the editor toolbar, camera, gesture history and mini-game timer. The Drift dock adds laps for circuits. Play returns to the current draft. Drift uses the shared environment selector and context docks for props, textures and zones. Road tools restore the Drift clock. The cone corridor supplies its own surface and timing gates.

Race and Drift share the **Test car** row in the editor. Reuse the car artwork and pressed selection from the race picker. Both **Drive** and **Drive from here** use the selected car. **Race track** opens Race Setup with that car selected, where it can be changed for that race. Drift **Play** uses the car’s Drift setup. The selection belongs to the editor session. It never changes the course, its publication or the player's saved car.

## Controls and button mapping

Keep Pedals and Button mapping above Touch controls. Keep drag sensitivity beside the steering layout and hide it when using steering buttons. Hand and control size follow. On wide screens pair the first two groups and put the touch settings in two columns. Each group uses one shared Liquid Glass surface.

Keyboard and Gamepad use the existing Options card. Keep Save and Reset visible while the action rows scroll. Back discards the draft and restores the initiating button and scroll position. Menu navigation stays independent of driving bindings. While listening for an assignment, capture the next gamepad button before processing menu commands. Esc cancels capture.

Use the `options-controls`, `options-keyboard` and `options-gamepad` menu previews to check these layouts.

## Mobile keyboard behavior

Do not automatically focus text inputs or other form controls when opening or rebuilding a screen or dialog. Focus a safe navigation action or the dialog itself; retain explicit keyboard navigation and allow text entry only after deliberate interaction. Prefer touch-friendly selection over identifier entry.

## Architecture and boundaries
Application state, commands, persistence and navigation remain authoritative in appState/appController. Screen composition belongs to ui/screens and ui/modals. Shared DOM primitives in ui/menu use ui/dom and stable data-action attributes. styles/app.css defines the production cascade. styles/tokens.css owns reusable design tokens; styles/menu-system.css loads the shared shell, glass and painted controls. Each screen stylesheet owns its layout and content. Retain DialogController's focus/scroll restoration and existing modal semantics when migrating dialogs; the shell is not a new router or modal manager. No new framework, library, global state or gameplay dependency.

The layout is a full-bleed media layer, semantic header, scrollable main content and action dock. Grid reserves real space for actions and safe areas. Wide viewports reflow instead of scaling up phone controls. Avoid absolute content placement and nested scroll areas. Each screen owns content composition; no giant configurable screen component.

## Material contract

Neutral static-menu glass tint and artwork dimming use approximately half the previous alpha (ordinary optical actions 20% → 10%, grouped lenses 24% → 12%, general overlay scrim 84% → 42%, shared card fill 44% → 22%). Keep the photograph and its sampled optical source aligned. Home, Cup, Library/Discover, Garage, Race Setup, Quests, Nearby and Options/Results share the lighter material or corresponding destination scrims. Preserve opaque reading surfaces where the background is unknown or live, low-quality and accessibility fallbacks, and saturated primary, selected, danger and reward colors. Do not fade labels, apply opacity to a whole modal, or add live canvas sampling. Actual mobile contrast and appearance require verification.
Use one optical material per grouped dock, or independent optical buttons on an unfiltered action group; never nest backdrop filters. Controls inside an active group lens keep their painted states without a CSS backdrop filter. Scrollable groups only mount optics while intersecting the viewport; offscreen groups retain their paint. Keep semantic lists intact by putting group optics on a wrapper, and reserve action-like material and pointer cursors for interactive content. Visual groups default to shared optical glass over a controlled static source. Foreground artwork, dense data and live gameplay remain explicitly classified, with a scrim or readable paint where needed. Regular glass prioritizes readability; clear glass is reserved for intentionally composed static art. Unknown backgrounds use an opaque static card as the optical source, never the live race canvas. The editor chrome is an explicitly approved live-canvas exception using bounded Chromium backdrop lenses. CSS feature detection, reduced transparency and increased contrast restore readable opaque surfaces. No canvas readback/copy, additional WebGL context, full-screen backdrop filters or JS frame loops. Respect reduced motion; controls retain visible focus and 44px minimum targets (48px primary).
Menu glass uses LiquidGlass.dev's upstream SVG refraction of aligned copies of static artwork in Home, Track Library, Race Setup and Options. All independent actions use the shared clear tint and rim geometry; primary actions use the orange tint for readable dark labels. Grouped navigation gets one lens, never one per tab. Selectable Track Library tiles use one static-art lens per visible card, capped at eight simultaneous card lenses; offscreen tiles retain translucent paint. Favorite/overflow icons remain unfiltered with 44px hit areas. Options' native sliders, toggles and grouped settings retain paint-only selection feedback. Low quality and reduced transparency/high contrast use opaque surfaces. No live canvas sampling, WebGL or idle animation. Race Setup's single Day/Night toggle is the exception to static artwork: it uses the same vendored optical engine in content mode over two crossfading sprite frames. A tap changes race state immediately, then plays a 1.5-second transition with at most three optical map settings; no optical layer wraps the label. Low quality, reduced transparency/high contrast and unsupported filters keep the native painted toggle; reduced motion shows the endpoint without animation. The material adapter cancels the transition and destroys the lens on rebuild or navigation. The Track Forge material adapter shares a circular lens profile with a broad curved shoulder across actions, groups and lighting artwork. A separate paint-only reflection follows sky illumination continuously and casts a local glow without rebuilding displacement maps each frame. A delegated pointer adapter supplies contact-position illumination to every native button, preserving simultaneous racing pointers, native hit areas and click behavior. Independent optical actions use the upstream spring and Surface geometry for their glass, tint and shadow; native buttons keep stable labels and hit areas. The contact reflection follows the moving tint rather than painting a second rim. Paint-only controls keep stable geometry and contact illumination. Reduced motion keeps optical geometry at rest and shows the contact reflection immediately. Android WebView visual fidelity and frame pacing still require device review.

Race Again shows the last playable solo track by name and outline. To change course, use Tracks → Choose track. Players without a saved race get a single Race action that opens that library. Author credit, race times, tuning details, Cup placement and medal targets belong in their respective feature screens.

Home's Options gear displays a painted warning triangle only for a cloud failure or required reconnect. The accessible label and tooltip still describe pending work, connection and sync progress. Sync events update the existing control in place. Opening Options while a warning is visible selects Profile.

Home's Android Back confirmation uses the ordinary in-game modal and two independent static-card lenses. Only an explicit Exit action calls the native app exit bridge. The legacy native dialog remains the recovery path when web navigation cannot handle Back.

## Championship event presentation

The weekly hub uses an editorial event poster with the featured car palette, full-color racer or special-prize art, a separate worldwide-rank lockup and one entry action. The hub spotlights the featured artwork and first three current racers before the compact secondary modes; the native scrollable body preserves access to those modes and the existing resume/settlement actions. The podium places the leader above the other two racers, preserving shared ranks and portrait rarity rings. Dense standings remain non-optical. The circular Leaderboards action sits beside Current leaders. If event data is unavailable, the secondary list keeps standings reachable. More cups scrolls to the secondary modes and focuses the first choice without activating it. The current event detail puts the closing deadline and race lineup before the reward gallery; the previous-event settlement notice appears only in the hub. Dates remain explicitly UTC, rendered in readable calendar form. Card tier previews use existing portraits and the actual Legendary alternate pose, with a non-optical artwork surface and shared Liquid Glass actions. The primary preparation control follows the active event car color, preserving disabled and accessible fallback states. Phone layouts use available safe-area space; no new animations or live-canvas sampling.

### Championship standings

The personal rank is a static foreground artwork poster: gold, silver and bronze follow exact worldwide rank, not rounded score, car color, or reward rarity. Other ranks use neutral paint. Active first place is a Cup leader, not a settled champion; archived first place uses neutral historical wording. A single known participant is the first racer to set a record, not a top-100% achievement. The poster uses the actual equipped portrait (or its existing initial fallback), separates score and total time, and standings reuse factory vehicle thumbnails. Compact week arrows preserve the server-selected Cup identity and the nominal UTC week label, including early advancement. Dense standings and artwork use no additional optical lenses; shared board and navigation controls keep the LiquidGlass.dev adapter. No new reward, publication or ranking behavior and no idle animation.

## Racer collectible artwork

Weekly Cup prizes are always sharp and full color, regardless of ownership. Garage alone uses full-opacity grayscale for unowned racer previews and a labeled lock control. Owned racers remain sharp and full color. If ownership changes while the racer is visible, a single color reveal communicates the unlock; reduced-motion preferences show the final color immediately. Glass belongs to the surrounding UI, never a blur on the reward artwork.

Home displays the featured full-body collectible behind controls. The loading screen and Tap to start show only the session backdrop, brand and startup controls. The account features at most one collectible at a time, independent of the race car and profile avatar. Featuring another collectible replaces the previous one; clearing it removes only the decorative artwork. The dedicated Collection is accessible directly from Home, Cups and inbox card rewards; it is not part of Profile settings. Home uses a stacked-card navigation icon and indicates unrevealed awards. Collection categories include Cup and Season Pass cards across all cars. The Garage remains focused on vehicle customization. Profile customization uses separate Avatar and Topper actions with a current portrait/emblem and selection summary. Avatar opens a two-column portrait gallery with a clear equipped state and an independent draft; Back cancels and Save commits. The picker retains 16 free Common starters and eligible owned card/seasonal portraits; players can also use their initial. Onboarding offers the same free starter choices. Profile, friends and leaderboard use the selected portrait and its rarity ring. Legacy accounts without a profile choice retain their previously featured portrait until they explicitly select one; changing featured artwork never changes the profile. Legacy multi-equipped documents project only the first valid featured artwork in canonical car order until the next explicit feature or clear; ownership and vehicle skins are unchanged. Home alone exposes Place racer, with drag/pinch, size, hide/show and reset. Done saves one normalized placement through the device-local atomic preferences snapshot. Home applies it behind the title before entry. Legendary motion prepares the verified mesh and first frame behind the title, with a five-second bound on the additional startup wait. A slower rig continues preparing for the same Home visit after entry, with the static artwork visible until playback is ready. Leaving Home or changing the featured artwork cancels the previous rig. Coordinates represent fractions of available travel (0–1), with a bounded scale of 0.25–1 and default 0.7. Legacy divergent placements use Home, falling back to Start if Home is missing; both legacy fields are mirrored for rollback. The decorative sticker never intercepts normal menu input. The additive cloud profileAvatarId preserves existing ownership and seasonal release restrictions.

Collection opens independently of Garage. Shared Liquid Glass frames navigation, sorting, rarity filters and home artwork controls. Cups and Season Pass have separate tabs. Show Other when historical entitlements or gifts lack a card receipt. Default to Cups when both card categories have items, or Season Pass when only it has cards. Keep the selected category when inspecting a card or refreshing the collection. Each tab has an empty state and filters apply within the selected category.

Keep the two-column artwork sharp. Cup racers get a muted spotlight sampled from the outfit with a steel blue fallback. Opened Cup cards share the gallery track and frame unless the published racer supplies its own background. Common supplies the default for that racer. Season Pass cards inherit their season background unless individually overridden. In both editors, zoom and pan move only the driver. Card placement leaves Home and avatar portraits unchanged. A static contact shadow grounds the racer, with extra rim lighting above low quality. Show the best finish and cup dates on the front. Tap to rotate to stats for the same collectible, including up to three recent revealed results. Season Pass cards use their own scene and a back with the driver, pass level and track. Owned cards show their recorded acquisition date in UTC, or December 2026 when no date exists; locked cards and Studio previews retain the event date range. Respect reduced motion. Cup and Season Pass cards use the same fullscreen Collection viewer and 0.63 width-to-height ratio. The header goes back, and side arrows and horizontal swipes follow the visible cards in filtered gallery order. Keep one optional Display at home action. Newly earned cards retain their reveal flow. Clearing home artwork preserves the profile avatar and race car. The card component owns the front, back, tilt and shared foil. Keep the Common sheen, Rare ice blue, Super Rare cyan and violet, and Legendary rainbow finishes. Only the two highest tiers sparkle.

## Shared control defaults

Use `setupChoice` for a standard pressed button and `setChoiceActive` to update its visual and accessible state together. Use `labelGroup` on the existing container to preserve its material. Use `statusText` for a status paragraph. Keep tab, radio and alert semantics distinct.

Library and Discover share `createTrackSearch` for expansion, clearing and keyboard focus. Library filters on input and restores its query. Discover submits explicit searches, normalizes short codes and respects the busy state. Escape closes search before the containing dialog.

Disable the native WebView tap highlight on interactive controls. Press feedback uses the upstream optical spring for independent static actions and a contact reflection without a second rim; paint-only controls retain contact illumination. Results actions retain the shared optical lens and contact reflection but do not resize the displacement map on press, so opening a results sheet does not compete with optical spring animation. Keyboard focus outlines and persistent selection colors remain intact.

`button()` assigns `data-menu-action-intent` to every shared DOM button: `primary` for `.tf-menu-action--primary` / `.button-primary`, `danger` for `.button-danger`, and `secondary` otherwise. Danger takes precedence if a button has conflicting legacy classes. Click feedback and static menu glass use this intent for confirm/danger feedback and primary/danger material styling. Legacy class selectors remain as CSS fallbacks for class-only controls, and the host retains class-based feedback fallback for native or externally authored buttons.

menu-glass.css owns optical material and its static-art fallback; menu-controls.css owns painted controls; menu-dialogs.css owns base dialog layout, field geometry and minimum touch sizes. Options, Track Library, Race Setup, Results and the player topper picker have focused stylesheets. An unclassified new
dialog must already look like Track Forge, not the retired angular theme.
Use the existing button and setup-choice classes; selectable buttons expose
aria-pressed and the matching active class. Specialized pickers (including
topper icons/colors) may set layout, glyph size and swatches, not create their
own borders, selection bars or typography. Keep 44px touch targets and wrap
choices rather than shrinking them. Static optical surfaces may enhance these
defaults; live editor tools use optical backdrop material on supported medium/high quality, with the same opaque rounded fallback.
Do not introduce square action styles, clipped corners or a new optical layer
for a settings choice.

Static artwork capability is declared once in menuGlass.ts. All ordinary
button, tf-menu-action and modal-close actions on those screens automatically
use the shared paint and optical layer, independent of whether they appear
in the body, footer or a form. CSS uses the data-menu-material capability
rather than repeating a screen/action allowlist. New content panels use createUiSurface and receive shared group optics; individual dense rows and grouped settings choices stay paint-only, and closed
diagnostics do not mount lenses. Race setup retains its existing optical
mode/lighting choices. Screen CSS may arrange controls but must not duplicate
their optical paint, geometry or low-quality fallback.

Options defines the visual reference: soft rounded geometry, sans-serif
labels, orange selection, a subtle illuminated rim and readable graphite.
Repeated content actions and editor chrome share material tokens in tokens.css; do not mount a lens per cup row or per child of an editor group. Tools and View disclosures are mutually exclusive. Keep their
layout and editing commands separate from shared paint.

## Adoption review gates

The Apple adoption guide is the design reference, not a native SDK dependency.
Our DOM controls do not automatically inherit SwiftUI/UIKit behavior. For every
migration, review the following alongside the existing interaction contracts:

- **Controls:** use native button/input semantics with shared styling; reserve
  glass for functional groups. Use shared spacing, generous row heights and
  concentric geometry. Add fluid selected-state transitions only when they
  communicate state, preserve keyboard focus and respect reduced motion.
- **Navigation:** use a bottom dock on compact screens when useful, a rail or
  split layout on wide screens when it improves the task. Keep content and
  navigation distinct. Extend decorative media behind chrome; never obscure
  interactive content or require a tab bar on a screen without destinations.
- **Scroll edges:** if content can scroll behind fixed chrome, fade or obscure
  that content near the edge to protect legibility. The default shell reserves
  space for controls; do not add a blur merely to imitate the effect.
- **Toolbars:** group actions by purpose, not just availability. Use consistent
  icons and accessible names for icon-only actions. Remove hidden actions from
  layout and focus order; if swipe actions exist, keep contextual actions
  consistent. Add reusable primitives when their first screen needs them.
- **Sheets and menus:** compact tasks may use inset sheets; expanded tasks use
  opaque surfaces. Anchor contextual menus to their initiating control and
  restore focus on dismissal. Preserve existing modal behavior for destructive
  confirmations, nearby consent and pause; do not imitate nonmodal Apple
  action sheets at the cost of application safety.
- **Organization:** use readable title-case section headings, grouped rows
  and consistent padding instead of all-caps boxed panels. Settings use forms
  and native semantics rather than making every row an optical effect.
- **Search:** library browsing comes first: a compact icon opens search on demand; closing clears the query, and returning from race setup restores the previous view. The adjacent discovery filter icon reveals environment, ghost duration and tags on demand; closing the panel preserves applied filters and indicates their count. Explicit filter or page changes reset result scrolling, while card updates retain the previous scroll position. Use semantic search and verify keyboard
  resizing, safe areas and clear/dismiss behavior. Placement follows available
  space and task; no separate search tab unless search is a true destination.
- **Platform verification:** test Android WebView, desktop, touch and keyboard.
  Verify contrast on the actual artwork (including the brightest background),
  selected/disabled/focus states, text scaling and supported accessibility
  preferences. Add a documented opaque fallback where a browser does not support
  backdrop effects; do not assume CSS accessibility media queries map to every
  Android accessibility setting. Profile grouped effects before enabling lensing.

App icon variants and Apple-specific SDK APIs are outside this menu migration.
Visual parity with native Liquid Glass and adaptive optics remain unverified.

## Reference implementation: Landmarks

Apple's [Landmarks sample](https://developer.apple.com/documentation/swiftui/landmarks-building-an-app-with-liquid-glass) is the reference for composition, not a dependency or a mandate to copy its appearance.

- Background extension: keep decorative media separate from interactive content. Extend the image behind navigation; keep its headline and actions in their own safe, legible layout. Use existing artwork and static derivatives, not stretched text or live canvas copies.
- Adaptive navigation: on a wide track library or race setup, a rail/list and detail pane may coexist. On compact displays the same selection opens a detail view using the existing application navigation. Preserve selection, back behavior and scroll restoration; do not duplicate state.
- Horizontal browsing: allow circuit/vehicle artwork to extend to the visual edge when useful. Reserve leading and trailing scroll insets so the first and last interactive items can be fully visible and focused. If content passes behind navigation, add a protective scroll-edge treatment and verify pointer access.
- Functional toolbar groups: separate sharing from collection/favorite actions and detail controls with real spacing. One optical surface per group; avoid one large indiscriminate pill or a glass border on every icon. Reference: [Landmarks toolbar grouping](https://developer.apple.com/documentation/swiftui/landmarks-refining-the-system-provided-glass-effect-in-toolbars).
- Coordinated custom effects: Apple groups and identifies custom badge shapes for transitions. For Track Forge, keep stable control identities across state changes, share material geometry where practical, and reserve badge/medal animations for meaningful achievement states. Honor reduced motion and cancel transitions on navigation. Morphing is an optical-phase experiment, not a foundation feature.

Each page review must show the compact and expanded compositions, actual artwork behind controls, and relevant interaction states. Do not add a native SwiftUI layer or change app icon packaging for this redesign.

## Delivery
One production design, no theme switch, experiment flag or parallel UI. All migrated menus use the shared material for every player. Remove superseded per-screen paint rather than stacking overrides. Preserve screen-specific layout, HUD styling, accessibility fallbacks and old track/save compatibility.

| Slice | Deliverable |
| --- | --- |
| Foundation | Shared shell, material, controls, reference lab; no production page change |
| Optical material | Static-art lensing spike; compare fidelity and frame pacing; fallback required |
| Home | Artwork-led entry, one prominent Race action, compact navigation, Race Again and update access |
| Race setup | Large vehicle showcase, track flyover, concise readable configuration |
| Track library | Full-screen circuit browsing with fixed header/footer, two-column results and filtering that never changes shell size; preserve shared/read-only semantics |
| Options | Calm grouped settings and floating category navigation; fixed full available height across tabs, with only the settings body scrolling |
| Nearby and cup | Connection, consent and round state prioritized |
| Pause and results | Compact interruption and result-led celebration; static optical result actions, no live-canvas filter |

Editor chrome uses LiquidGlass.dev native backdrop refraction on Chromium; in-race HUD remains a separate gameplay interface without live lenses. Each screen gets its own PR, component contracts, portrait/landscape/desktop review and real browser screenshots before approval. Check 320px narrow, 360x780, 780x360 and 1440x900 CSS pixels, enlarged text, safe areas, keyboard, touch, disabled/selected states, scroll/focus restoration and reduced motion/contrast. For optical changes compare Android warm/cold frame pacing per race-performance.md. Do not loosen existing checks.

The reference lab is a developer-only route: run npm run dev and open /qa/menu-design/. It uses the real shared primitives and existing car artwork. It is not an approved screen or packaged production route. No production imports until the first screen migration. Rollback is independent per screen.


## LiquidGlass.dev migration (phases 1–2)

The shared `attachMenuGlass` adapter mounts upstream `lg-panel` only on explicitly approved static-art menus. Standard body/footer/form actions on Home, race setup, library, Options, Cup and Nearby use independent lenses; race setup choices retain independent lenses; library toolbar and Options categories use one lens per group. Native buttons, tabs, inputs, commands and focus behavior remain authoritative. Track Library tiles are the bounded visible-card exception; no nested lenses inside track cards, or lenses on car cards, flyovers, live gameplay or editor; the editor has its own live-backdrop adapter. The source is the screen artwork with its scrim in the same CSS background. The library is vendored unchanged from gentpan/liquidglass commit `d5db099ef00828496aa2733e4f35542c05a0b1f8`, with attribution in src/vendor/liquidglass. Lazy-load only on medium/high quality; remove panels on navigation and accessibility preference changes. The former custom edgeRefraction engine has no remaining consumers and is removed. CSS paint-only fallbacks remain available when optics are unavailable. Phase 2 implementation proceeds on the user's request after phase 1 mobile/build verification; production merge still requires CI and Android device visual/frame-pacing review.

Cup and Nearby navigation use the same static harbor artwork for their action lenses; the live flyover is never sampled. Pause uses its opaque static dialog card as the source for shared action optics, never backdrop filters over the race canvas. Results, including cup and nearby finish screens, use the Options static harbor backdrop and shared optical action material. The medal and standings are content, not optical surfaces; the results/splits card swap reconciles independent lenses without sampling the race canvas. Physical Android visual and frame-pacing verification remains required before merging optical changes.

Options reconciles newly inserted or hidden action controls while open; download polling preserves existing button identity and does not recreate lenses for unchanged progress controls. Release notes and progress retain native semantics.

## Remaining compact dialogs
Editor menu and Share track now use independent SVG action lenses (including icon actions), and editor settings selects have a single lens around the native field. Their own opaque gradient card is the static source, never the live editor canvas. Low and accessibility fallback preserve painted controls. Unsaved changes, track naming/renaming and player-name onboarding inherit shared action optics over the static card, with the shared painted fallback. Android's system Back exit confirmation is a native dialog, not a DOM modal: its rounded panel, warm primary and graphite secondary native ripple drawables match the menu palette without adding a WebView bridge or live backdrop capture. Preserve native Back/Stay/Exit behavior and accessible scalable text. The native dialog remains opaque independently of graphics quality.

## Race setup length and ghost discovery

Circuit race length is selected in Race Setup (1, 2 or 3 laps), not Options. Point-to-point routes stay single-run. The existing saved lap preference and ghost storage format are unchanged. Car indicators identify cars with a replay at any supported length; lap indicators identify lengths with a replay for the selected car. Creator challenges keep their existing cross-car and target-lap behavior. Indicators are informational, not separate actions, and reuse the same accessible choice controls.
Nearby hosts choose circuit laps before preparing a race or cup. Point-to-point rounds use a single run. For Drift, show the saved clock and laps in place of the lap control. Keep the points and multiplier on the Drift HUD, with live position in the space Solo uses for the ghost gap. Use the Nearby results sheet for scores, times and reactions.

## Live editor chrome

The editor screenshot review supersedes the former paint-only decision for editor chrome, not the racing HUD. Editor menu and Share track use separate static card-backed lenses. `attachEditorGlass` uses the vendored `createGlass(..., { mode: 'backdrop', fit: true })` engine directly on native controls and contextual surfaces; Chromium/WebView composites the existing Phaser canvas behind them. Independent navigation, undo/redo, disclosure triggers and track actions have small lenses. An expanded Tools/View drawer, contextual dock or selection/diagnostic panel has a single lens and unfiltered native child controls. No canvas readback, canvas copy, extra WebGL context, fullscreen filter or idle JS render loop. Medium uses a 0.75 map scale and High uses 1, with no chromatic multipass or blur on either. Existing geometry, safe areas, pointer capture, accessibility names, editor history and preview semantics remain unchanged. Low graphics, unsupported backdrop filters/engines and accessibility preferences keep the existing opaque paint. Destroy all lenses on screen replacement, navigation or preference change; closed drawers do not retain a lens. Browser verification must check real SVG backdrop filter references, not just CSS appearance. Physical Android contrast, refraction and frame pacing are still required; this change does not claim those measurements. Rollback removes the editor adapter and its live styling without touching the static menus or game rendering.

Race Setup steps across supported lap counts and cycles only valid race modes using native buttons. Ghost availability is conveyed by the car and lap icons with accessible descriptions; redundant prose is omitted from the solo dashboard. Creator and practice guidance remain where applicable. Same-track preference changes update the mounted modal, car selection, lighting artwork and flyover canvas rather than rebuilding its DOM and SVG lenses. Drift condition changes likewise update the mounted dashboard, preserve the selected car and fitted cone canvas, and leave the Start button's existing readiness state intact. A different course, finish, navigation or quality change retains full teardown.

## Startup artwork

The title chooses one of four compressed harbor portraits once per page boot, before loading the game. Only that image is requested by the title. The wordmark, progress and Start/Retry action are separate from the background artwork. Startup and Home share one local transparent Wheeligans wordmark with an accessible heading. The circuit (top-right in landscape, above the Start action in portrait) uses the last-race repository and actual saved/official track centerline, not the harbor scene's identity. First launch or a missing track leaves the circuit label hidden; the existing texture warmup fallback remains unchanged. Every formerly hardcoded harbor menu backdrop inherits the same selected session image.

The startup title uses the same upstream LiquidGlass.dev static artwork adapter and circular optics as the menus. The native Start action has a capsule lens and shared contact/elastic feedback, while a visible last-circuit label has one compact group lens. Both align to the selected image rather than a hard-coded harbor asset. Initialize while warming race textures, once the real graphics preference and renderer are ready; hidden actions acquire their lenses when revealed. Failed startup, unsupported filters, Low graphics and accessibility preferences use opaque paint. Dispose both lenses and touch listeners when leaving the title. Portrait reserves distinct brand, image and action rows; the original four images are unchanged. The portrait image element retains its intrinsic aspect ratio and is bottom-aligned inside the art row, so the top-edge mask fades the actual photograph into a continuous harbor-sky gradient rather than fading empty object-fit space. This preserves the whole vehicle and the road under the glass actions on tall phones. Landscape retains its existing split layout. A one-shot 1.65-second scan reveals the mark from bottom to top over a muted guide, with a warm/cool scanning front and bounded spark and ambient effects. Once the graphics preference is known, medium/high Chromium may mount one fixed-size LiquidGlass backdrop lens on the moving front (no per-frame map updates); Low and unsupported engines keep the CSS reveal. Reduced motion shows the finished mark. End, cancellation, retry and title exit dispose the lens; startup readiness is never gated on the animation. No additional canvas, runtime dependency or idle animation. The optical sweep is a title-only exception to the no-idle-motion contract. Android visual and frame-pacing review remains required.

Startup and all static harbor menus resolve one lazy session artwork selection from titlePresentation.ts. Boot sets --session-artwork-image on the persistent app root before loading the game. Navigation and rebuilding never reroll the car; a new document launch does. All static menu backgrounds retain their existing scrims and optical sources; the two obsolete fixed harbor assets are removed. Live gameplay/editor canvases, compact opaque dialogs and vehicle-specific art are unchanged. The startup Start capsule uses the stronger existing artwork optics, a low-opacity warm tint and light foreground text. The portrait photograph extends behind the action rows to supply real road reflections. Opaque orange remains the accessible/unsupported/Low fallback; no changes to other menu actions or the player's car.

## Notifications

Shared notices use one safe-area-aware top stack with compact painted glass material and a restrained accent. Each toast can be dismissed by tapping, clicking, or activating its keyboard button. Notices, including quest completion and export confirmations, expire after ten seconds of real time even while a race is paused. Snapshot refreshes do not restart or redisplay the same notice after dismissal or expiry. Passive destination loads and cached-data refreshes use the shared compact top-right loading overlay, fixed to the safe area and outside the scroll layout. Keep the last available content, selection and scroll geometry visible; pending reads must not insert rows or block gestures. Genuine errors, empty states, retries and transaction-specific busy labels remain visible in their owning workflow. The overlay disappears when the load settles or the destination closes. No additional optical lens or backdrop filter is mounted for transient messages. Entry motion is disabled for reduced motion.

## Mandatory material contract (default-on migration)

`createModalFrame` declares the default static-card optical source for every new modal; no per-screen registration is required. Existing artwork-backed menus may override the source in the adapter. `createMenuLayout('static')` provides the corresponding screen capability. `button()` provides the shared action intent. `createUiSurface(tag, className)` defaults to glass; explicit 'artwork', 'live' and 'dense' classifications remain paint-only. Group lenses take precedence over child actions and nested groups. Keep the count bounded; use a group rather than one lens per repeated item.

The existing Cup reward, facts, lineup, ghost and rank panels, Options settings groups, Garage tuning/paint groups and Nearby roster start the surface migration. Existing title, home, track library, race setup and other shared dialogs inherit the adapter. Race HUD and live editor chrome retain their specialized material policy. A visual audit and Android profiling are still required before declaring the migration complete.

`npm run verify:ui -- origin/main` checks additions to production UI for direct button construction, raw visual panel construction and ad-hoc optical filters. The Frontend verify job compares the PR/push against its actual base and runs the checker regression tests. This is a migration gate, not a claim that every legacy surface has been reviewed or that arbitrary CSS cannot bypass it. Use `createUiSurface` with a documented explicit exception instead of an inline bypass. Future migrations remove old material CSS when its layout is touched; never expand the checker exemptions to hide an error.

### Shared race preparation

Race, Solo Drift, Arcade and multiplayer lobbies share `createPreparationCarPicker`. The picker owns the tuning meters and the paired Tune and Appearance controls. Nearby Cups show stock values and Appearance only. Show equipped artwork, compact tuning meters and the mode’s own badges. Keep the internal color IDs out of car names. Use body style for accessible labels and identify actual paint separately. Race and Arcade read the five Race allocations. Drift reads steering lock, rear grip, power and brake bite from its own build. The picker keeps the mounted artwork and active buttons across selection and settings changes.

The solo setup leads with the existing route overview and floating route/difficulty context. The four equipped car cards precede two compact shortcuts to the existing Garage tuning and appearance tabs; no duplicate car hero or performance meters. Laps and race mode share one glass surface. The existing animated Day/Night artwork and independent Clear/Thunderstorm/Snowstorm weather control share equal-width space and retain their native controls. The footer contains only the start action, outside the responsive body and its scroll fallback. The selected environment's existing ground palette supplies a static backdrop without sampling the flyover. Standard race labels do not advertise player upgrades. Stock-only restrictions and other race preparation modes remain unchanged.

Race Setup and Nearby default to a static route overview with start and resolved recovery checkpoints. The live flyover is opt-in, capped at 2× device pixel density, and stops while the map is shown. The map and flyover are artwork/live content and are never optical sources. The static SVG opens fully fitted, including tall and split routes. On solo preparation, context, mastery (including its existing next challenge) and map actions share the artwork panel but reserve their own space outside the drawable viewport. The map artwork is removed from intrinsic grid sizing so even extreme routes cannot expand the scrolling body; short landscape spans the map across both rows, with environment controls next to race configuration. The shared map supports one-finger or mouse drag, pinch or pointer-centered wheel zoom, keyboard controls, and Fit; zoom is bounded and resets on resize, new course or switching to live. Gestures do not affect race state or the live renderer.

## Visual acceptance gate

New or materially changed destinations need a captured visual review at 320px portrait and short landscape, including empty, loading, error and populated states. Verify hierarchy, navigation discoverability, native controls, safe areas and touch targets. A passing material checker or a successful browser smoke test alone is not visual design approval.

### Home and player navigation

The upper-left portrait and name form an unboxed Profile artwork action. The separate Liquid Glass level/XP control has a trailing chevron and opens Career independently; both retain 44px minimum targets. Friends and Inbox have independent header shortcuts; the Friends badge shows pending incoming requests, and opens Requests directly when nonzero. Inbox retains its unread and gift count and historical Friends link. Home transient notifications sit beneath the header and season poster in portrait or in the right artwork column on short landscape, preserving the shared readable notification material. Options and available updates stay in the header. Season Pass opens with one tap on the seasonal artwork. Reuse the selected pass’s published poster with its bundled fallback, season name, progress and available spins in both Home and Studio. In portrait, blend it below the wordmark and put Place racer in the lower-right corner of the artwork above the mode selector. On landscape phones, put the compact poster and progress side by side below the identity controls, aligned with the play controls and navigation. Use the same compact treatment below the wordmark on short portrait screens. Keep the wordmark and rank above the artwork on the right and Place racer in the lower-right safe area. Existing eligibility, rehearsal and outstanding spin rules apply.

Solo, Cup, supported Multiplayer and Arcade share one mode selector. Solo is the default. Arcade appears only when a game is live. It shares the white inactive label and orange selection treatment with Solo and Multiplayer. The Mini Games action shows the live game count. Only the action opens the catalog. Keep all four modes on one row, including the Cup countdown. Each mode shows one primary action and its own short context. The Cup panel uses the active server configuration, then the confirmed featured paint car, or the bundled weekly rotation for local play. Unconfirmed cloud events use generic copy. A gold trophy marks Cup. Show remaining time only for a confirmed active window or the local offline calendar. Stop the clock at expiry and when leaving Home. An unfinished Cup shows completed rounds, Resume Cup and a separate All Cups action. Completed and expired checkpoints stay in the hub.

Arcade holds the game selector and Play action in place while the course and standings load. Keep the course map, timer, cars, Garage actions, podium and Play visible together. In short landscape, place Play beside Tune and Appearance. Only the expanded score list scrolls at standard phone sizes. Cup and Arcade use `createStandingRow` for the portrait, driver, car, tuning, podium color and scores. Highlight the driver's existing row in the top ten. Show a separate best only when the driver is outside that list, without guessing their rank. Preview `arcade`, `arcade-best`, `arcade-standings`, `arcade-loading`, `arcade-empty`, `arcade-verifying`, `arcade-verified` and `arcade-retry` in the menu gallery.

Tracks opens Choose track, Discover when available and Create in the play area. Back, Escape and Android Back dismiss this group first. Create opens the existing editable track library. Discover retains the marketplace modal and signed import service and returns to its entry point. Garage, Collection and eligible Quests remain direct destinations. Unrevealed cards and claimable quest rewards have separate indicators.

Use one shared LiquidGlass.dev lens per identity, mode selector and navigation group. Keep layout containers non-optical and use the shared action materials for independent controls. Preserve the session artwork, saved racer placement, placement editor and existing guest visibility rules. Check 320px portrait, short landscape, focus restoration and device visuals before release.

### Season Pass reward road

Keep the selected season’s marketing artwork, progress summary and reward-lane headings together at the top of the scrolling reward road. The header is compact in portrait and uses a side-by-side artwork and summary on short landscape screens. Its non-optical artwork and dense heading stay readable while the reward rows scroll beneath it. Keep the current-level jump, preview return scroll position and footer actions intact. Reveal keyboard-focused cards below the sticky heading. Season selection and rehearsal controls remain in the scrolling body. Verify at 320px portrait and short landscape before release.

### Abandoning a race

Pause uses the destructive Abandon Race action instead of Quit to Home. It freezes the run and opens ordinary results with a did-not-finish outcome, without a score, ghost, medal or quest reward. A Cup round remains incomplete and can be retried or left; Nearby retains its explicit Leave Race flow.

### Results → Garage → rematch

Ordinary solo race results use a top-left glass back chevron to open the existing race browser and a separate Home action in the footer. Garage remains available when the tuning route is supported. Garage opens the performance tab on the actual raced car; Save & race commits all valid builds before restarting the same track, car, mode, laps, difficulty, lighting, weather and grid with the current allocation. Factory allocations clear old tuning overrides. Closing Garage returns to the same results without starting a new race; an unsuccessful save retains the draft and reports the error. Late finish notifications must not dismiss Garage or record another result. Cups and Nearby retain their dedicated navigation; unranked practice retain their existing eligibility and reward rules. The shared action/material components are unchanged.

### Home → Race Setup

Race Again opens Race Setup for the last eligible solo race. Lead with the course map and live preview, reuse the four equipped car choices, and place Tune and Appearance beneath them. Replace solo-only paint/finish prose with five compact T A H B O meters sourced from each saved Garage allocation (top speed, acceleration, handling, braking, off-road); preserve the accessible cosmetic description and full tuning labels. Other race picker contexts retain their existing content. In landscape, keep the course and environment controls beside the car and race settings. Responsive gaps distribute spare height; Start Race stays in the existing footer above the bottom safe area. The saved car, mode, difficulty, laps, lighting, weather and applicable ghost are visible before launch. The player can adjust the setup or return Home. Only Start Race launches a race. The draft belongs to the selected track and is discarded on Back. Garage saves and explicit difficulty edits keep their own persistence rules. Changing car, laps or mode clears an incompatible ghost choice. A missing requested ghost must never silently start an unintended race.

### Race Setup entry points

Race Setup opened from the Creator workshop or Discover retains its typed entry overlay. Closing it returns to that destination, including the original Discover Home/Nearby origin. Garage and Options (including player name changes) retain this context on save or close. The ordinary race library and editor retain their previous Back behavior. This is ephemeral application navigation state, not a persisted menu stack. Android Back uses the same close-overlay command. Returning to Discover reloads its catalog; restoring query, page and scroll across screens remains a separate improvement.

### Post-race friend challenges

Eligible completed solo races on shareable tracks expose a secondary Challenge a Friend action. It passes the actual completed-run ghost to the existing signed track sharing flow, not an unrelated best ghost. Built-in tracks, unsigned imported originals, Cup, Nearby, owner Cup practice and Boost Practice do not expose this action. Creator-ghost reply races expose Send back my time only after beating the target. Inbox-origin winning replies first present the finish time, winning margin, required preset reaction group, collapsed community rules and one Send action. Confirmed delivery returns directly to Home and shows a ten-second dismissible confirmation toast. Losses and ties show only Race again and Home; the winner's Back action exits to Home without sending. No secondary actions or diagnostics are shown on private challenge results. Failed delivery keeps the selected reaction and permits retry. Dark static artwork and shared Liquid Glass controls preserve readability; file and Nearby imports retain explicit portable sharing. Challenges are casual, not verified leaderboard entries.

### Garage workbench

The Garage is a functional workbench rather than an artwork gallery. Its fixed header contains Tune, Appearance and Racers in one compact row, and the body uses a layout-only dense workspace with the existing car-selector and active-panel glass groups. Darken the static backdrop so tuning labels and meters lead. Tune never mounts the large vehicle artwork; Appearance owns that preview. At wide short-landscape sizes the car selector occupies a narrow column beside a full tuning panel, with the existing header close and footer actions retained. Keep 44px stat controls and 48px primary actions, preserve the single scrolling body, and verify at 320px portrait and short landscape. No new optical implementation.

### Cosmetics Shop

The Shop is a full-screen destination with bundled, static mechanic artwork behind Back, title and the coin wallet. Tapping the wallet opens the existing separate can exchange. The underground garage uses separate portrait and wide paintings. The browsing card and its Liquid Glass copies share the same responsive floor artwork so rotation updates both without remounting lenses. Keep the vehicle renderer outside the sampled artwork. The finish samples share a single three-column texture in Metallic, Chrome, Pearlescent order. The four-car picker, catalog and purchase dock each own one lens. Finishes and Effects tabs, samples and earned color buttons share the catalog lens, so unlocking more colors adds no lenses. The showroom takes up spare height in portrait. In landscape the controls sit beside the car, and wide screens extend the mechanic banner across both columns.

The active cosmetic uses the existing car renderer and a compact Test drive action. Material swatches are visual choices with ownership and featured status, not separate purchase controls. Finishes retain three swatches; Effects includes a fourth Light trails swatch in the same row, with balanced two-word labels and touch targets. Compact viewports reserve the effect color palette by reducing the showroom height, preserving the banner and purchase dock. The dock shows the active offer's authoritative price and any shortfall with Buy or Get coins. For owned items, show Open Garage for the selected car. Browsing colors and taking test drives only change the preview. After a confirmed purchase, Equip now applies the selected finish or the effect in the previewed color, then opens Appearance for that car once the save succeeds. Done leaves the purchase unequipped. Get coins enters the same atomic, reviewable purchase-and-can-conversion checkout; it does not split the transaction or grant coins separately. Checkout and transaction review keep the existing Back, error, refresh and confirmation contracts. The mechanic and vehicle are non-optical artwork; descriptions and status are dense content. Use a single scrolling body and a reachable purchase dock at 320 px portrait and short landscape. No change to pricing, ownership, paint data, trial isolation or economy authority.

### Discover card material and density

Repeated community cards retain their single bounded Liquid Glass lens. Explicit menu actions inside repeated cards use the shared opaque painted action tokens, including the orange primary fill, rather than requiring a nested lens. This protects contrast whether the card is in view, offscreen, on low graphics quality or in reduced transparency mode. Discover uses a darker static backdrop, a smaller route preview, single-line creator attribution with the full accessible name, and an icon-only save and report/block disclosure with 44px targets. Keep Race as the primary full-label action, voting visible, and moderation reachable without navigating away. Preserve two-column portrait browsing and horizontal short-landscape cards. Device visual review remains required.

### Garage appearance and paint collection

Use a single shared Liquid Glass paint panel with calm dark content surfaces and a consistent blue selection indicator for the navigation and car chooser. The actual finish remains visible in the vehicle artwork. Appearance places My paints and Reward history in the header. Previous and next controls cycle through cars above a large preview. Show a four-column body paint grid, equipped check, accessible paint odds, unlock counts, progress and cloud status. Show owned body skins in Appearance. The authenticated owner may also inspect published Legendary bodies for the selected car through compact tiles. Owner previews can launch an isolated test drive and never change ownership or equipment. Keep ordinary player visibility limited to unlocked bodies. Tapping an equipped paint or skin restores the factory finish. Group Matte and owned finishes under body paint. Give each owned effect (Neon, Tire streaks, Tire smoke and Light trails) a single color picker showing the current swatch and name. None appears first with a slashed circle and clears only that effect. Choosing an earned color enables the effect in that color. The picker uses the same earned colors across cars as the Shop. Back, Escape, outside tap and reselecting the current color leave equipment unchanged. Reflect the confirmed color in both the row and vehicle art. Equipped paint and neon follow the selected body, including Vintage 1920 and Monster Truck 1980. Restoring the factory finish keeps the body, and restoring the stock body keeps the finish. The collection uses dense, non-interactive tiles, compact Back/History controls and the authoritative unlock count; spare cans remain visible without implying that ownership was lost. Four columns are preferred where readable, with two on the narrowest phones. No economy, reward, multiplayer, physics or optical engine changes. Verify 320px portrait, ordinary portrait and short landscape, including syncing and failure states, before visual approval.


### Direct racer placement
Home alone exposes a Place racer action on the actual screen. During placement, navigation is inert and visually suppressed; the existing static racer artwork is the only editable object. Drag/pinch and accessible keyboard or size controls edit a local draft. Done persists the shared normalized placement through preferences; Cancel discards it. The title never mounts a second copy of the racer. Portrait startup uses one full-bleed, bottom-aligned artwork source with a readability scrim, avoiding a letterbox seam behind the logo and shared Liquid Glass controls; side cropping on tall screens is intentional. Racer artwork remains a non-optical foreground layer with static silhouette shading.

## Destination navigation and Garage saves

Navigable destinations use a shared 44px Back arrow before the title, in the top-left; the root home screen has no Back. Transaction/confirmation dialogs retain explicit dismiss/cancel behavior. Required onboarding and results without a meaningful cancel action do not gain a bypass. Garage is a full-screen destination, not a confirmation modal: keep the existing state-machine return route but mount only the destination's content and use a named region instead of modal dialog semantics. Keyboard Escape and Android system Back invoke the visible Back action. The existing Liquid Glass material adapter remains the optical authority.

Home, Race and Arcade open Tune on Race. Solo Drift opens Tune on Drift. Multiplayer follows the proposed round, including on guests with a different Solo selection. The editor and save handler share `garageDiscipline`. Each new Garage destination must declare which tab to open or which restriction applies. Car and discipline switches keep drafts for both budgets. Reset affects the selected car and discipline only. Restricted events keep their existing setup and appearance rules.

Tune has one explicit Save action. Successful persistence updates the saved baseline and retains the active tab and selected car; failure keeps the draft and exposes the error. Leaving a dirty draft offers Keep editing, Discard changes, or Save and leave. Appearance and Racers use their existing immediate persistence operations, including neon selection, without redundant Done/Save controls. Cloud status remains authoritative. The post-race Garage combines saving and starting a rematch in one action. Back from paint collection/history returns to its parent before leaving Garage. Component and application tests cover these contracts; no new browser automation is required. Rollback reverts this PR without changing stored preference formats.

### Menu previews

Run `npm run dev` and open `/qa/visual/menus/` on that server. Choose a screen or use Previous and Next. All five frames switch together and Vite applies CSS edits live. Use `/qa/visual/menus/#garage-tune` to share a local starting state. **Actual size** opens `/qa/visual/menus/?single#garage-tune` at the browser viewport for touch, scrolling and inspector checks.

| Preset | CSS pixels |
| --- | --- |
| `phone` | 390 × 844 |
| `phone-landscape` | 844 × 390 |
| `tablet` | 820 × 1180 |
| `tablet-landscape` | 1180 × 820 |
| `desktop` | 1440 × 900 |

For batch review, install the project's Playwright Chromium once with `npx playwright install chromium` or set `TRACKFORGE_CHROMIUM_EXECUTABLE`. The runner starts and shuts down its own local Vite server.

```sh
npm run qa:menus -- --list
npm run qa:menus -- --screens library,workshop,race-setup --devices phone-landscape,tablet --out qa/results/iteration
npm run qa:menus -- --screens options-controls,garage-appearance --devices compact,compact-landscape
npm run qa:menus
```

With no filters the runner captures every registered state on all five presets. The optional `compact` and `compact-landscape` sizes are 320 × 568 and 568 × 320. Open `qa/results/menus/index.html` to compare the captures or select any thumbnail for the full image. Use a separate output directory for each baseline you want to keep. The images and `metrics.json` stay in ignored QA output.

The visible count uses control center hit tests. Clipping warnings check bounds through scrollable ancestors. Inspect the images for wrapping, collisions, and artwork placement. Counts can include disabled controls. Device cutouts, browser chrome, GPU timing and native dialogs require device checks.

This development entry mounts game menu factories with a fixed event date, local fixture accounts and tracks, and the existing Liquid Glass adapters. It does not boot a race, contact account services, or submit purchases. Live gameplay and editor backdrops are omitted. Use the picker for navigation. A fixture can exercise local tabs and disclosures while actions that leave the screen can be inert. To add a preview, register its factory in the appropriate group under `qa/visual/menus/`, use `onDispose` for resources, and update the overlay coverage test for any new `AppOverlay` type. Run `node --test qa/visual/menus/report.test.mjs` and `npx vitest run tests/ui/menuPreviews.test.ts`.

On large screens, use available width for more tracks, racer cards and avatar choices. Keep map and setup controls together, retain a continuous Career reward path, and place progress beside quest or reward lists when both fit. Short landscape layouts share available rows between the header and actions. Keep scrolling local to the content and protect the existing optical panel limits.

### Mobile menu foundations

Use ice-blue fill and a visible edge for selected navigation choices. Primary actions stay orange, actionable quest rewards use gold, and redeemed progress uses green with explicit status text. Track Library, Setup, Garage, Cups, Nearby and Quests use destination-specific static gradients above the session image. Home and boot keep their session artwork. Never source optics from a live track preview.

Library and Discover share the circuit summary component. Each destination still owns its interactions, including moderation and votes. Cup and Quests share race outline icons. Quest progress and gift amounts are dense, non-interactive content with native actions kept separate. Friends uses the account portrait and initial fallback. Escape inside an expanded friend menu returns to its trigger before the destination handles Back.

Verify at 320px portrait, ordinary portrait and short landscape. Include a long player name, earned quest, read message with an unclaimed gift, painted vehicle and missing ghost. Confirm Career tabs clear the level panel and the library filters remain legible. Revert the foundation PR as a unit if needed. No stored data migration is involved.

### Fullscreen racer card inspection

Garage card inspection and manual new-card reveal replace the existing screen workspace with the shared reward reveal, keeping the native Back action and removing tabs, car selectors and Garage footer. In portrait the 3:4 card uses the available width and height; short landscape places details and actions beside the artwork. The existing pointer-driven foil and tilt remain on the card, with a separate swipe rail and accessible previous/next actions for browsing owned, revealed collectible types. This prevents navigation gestures from conflicting with card tilt. The viewer survives ordinary inventory refresh, closes if the selected receipt is no longer owned, and restores the original collection selection, scroll and focus on exit. Back before flipping an unopened card never acknowledges it. Artwork and static rarity lighting are non-optical; all controls reuse shared Liquid Glass actions. Content Studio and non-Garage inline reveal sizing reuse the shared card renderer. No additional animation loop, reward grant or storage mutation.

### Live race HUD
The race HUD uses painted glass with no live canvas refraction. Keep the elapsed clock dominant, with fixed-width whole seconds and subordinate millisecond digits in persistent DOM nodes. Rank, lap/progress and the optional FPS diagnostic have distinct hierarchy. The minimap caches its route and finish marker per race; only vehicle markers move. Preserve all existing touch target dimensions and steering feedback geometry, with the steering instruction visually hidden after meaningful input in the current HUD mount. Recent split feedback is neutral without a valid reference; actual ghost gaps alone determine ahead/behind colors. Existing confirmed-position announcements own overtake feedback. Checkpoint paint is thinner in race view, not in the editor. No additional animation loop or physics/timing changes.

## Player toppers

Profile → Topper opens a dedicated editor with a car artwork preview, eleven selectable emblems and six accent colors. Changes are draft-only until Save; Back cancels, and device persistence failures retain the draft and show feedback. Existing six icon IDs remain valid with updated artwork. Five new racing-themed icons are free choices, not unlockable rewards. All 66 combinations are packed into a single 1408×768 WebP sprite atlas with alpha; menu thumbnails and the pooled Phaser images share the same frame mapping. In race, emblems stay upright relative to the camera and retain the vehicle layer; the small ornament sits on a roof antenna fixed in vehicle coordinates, rotating and scaling with the car. The editor uses the same mount and size. In turns, a damped visual spring lets the tip trail the car and rebound as steering straightens. Pause freezes the spring and reduced motion leaves the antenna rigid. No per-frame texture creation, no pose-packet or physics changes.

## Reward reveals

Use the shared racer reveal for both Cup and season awards. The back uses the Wheeligans app icon. The charge, sparks, flip, foil and portrait follow the awarded rarity. Skip cancels the charge and brings up the final artwork immediately. Collection browsing and locked pass previews keep their inspection controls. Earned Season Pass cards open the shared celebration on a deliberate tap in the pass and remain face down until the player chooses to reveal them. Weekly Cup awards keep their existing presentation flow.

Paint rewards use a transparent artwork layer over the originating screen with a tap-anywhere dismissal. Keep the underlying controls inert until dismissal. The stack puts the rarest can in front and lists every color and quantity beneath it. Present only confirmed draws and claims. All cues use the existing game sound setting. Reduced motion keeps the result readable without waiting through a spin or flip.

## Shop opening

Show the selected car while the first catalog loads. Use the last published public catalog for immediate previews on later visits. Keep transactions and test drives disabled until receipt recovery, account refresh and current offers are confirmed. Only show an empty category after a successful check.

### Shop layout

The showroom groups the banner, vehicle artwork and car picker. The controls group owns the catalog, earned paint swatches and checkout in normal flow. Stack these groups in portrait and place them side by side in landscape. Keep the modal body as the single scroll container for small viewports and enlarged text. Preserve paint names for assistive technology and show the selected color above the palette.

## Cup and ghost race preparation

Championship owns the event spotlight and standings. Weekly preparation shows a single large route or an ordered vertical list with lighting, weather and laps. In landscape and on desktop, the list sits beside the equipped car and ghost controls. The modal body scrolls independently of the Race dock. Each Train action uses the exact Cup revision and round. Rules, deadlines, reward previews and standings are available from the information button. The optional Garage opens on the event car and returns to preparation without starting a run. The original verified scoring contract retains stock performance. Tuned verified Cups open on Tune for the locked featured car, with Appearance accessible; Save returns control to preparation without starting a run. The server freezes a build when a new run starts and retains it across the entire lineup and all shared retries. Training uses the saved build before a run and the frozen build during an unfinished run. Leaderboard entries display the build stored with the verified best.

For each new verified run, including after completion or abandonment, **Prepare** opens a review of the lineup, featured car, Race allocation or stock restriction, rival and remaining starts. Returning from Garage keeps the rival and shows the saved setup. Back leaves without spending a run. Only **Start Cup** commits a new attempt. If the account, Cup revision or attempt changes, review the current Cup again. Resume, round retry and verification keep their direct actions. A completed or abandoned final run leaves a disabled Race button with the reason underneath and highlights available Train buttons. An active last run keeps its continuation, retry and verification actions. A run covers the whole lineup, irrespective of the number of tracks.

Cup, personal, creator and friend preparation use the equipped car artwork and the same Show ghost preference as Options → Display. The preference defaults to on and persists on this device. Hiding a ghost affects the preview and replay car drawing only. It leaves the selected opponent, target time, timing comparisons, replay evidence and official attempts intact. Nearby human opponents remain visible.

## Wheeligans icon and card seal

The orange W and sweeping tracks sit 4% of the visible icon width left of center. Android adaptive icons put the tread background and transparent foreground in separate layers. Keep both launcher XML files and all five legacy density sets in sync. The PWA has regular 192 and 512 px icons plus a padded maskable 512 px icon.

Use `public/icons/wheeligans-mark.png` for the shared collectible card seal. Its transparent background lets each card's artwork show through the tracks. Keep the square launcher artwork out of the seal.

## Race finishes and rematch tuning

Use the finished car’s static harbor artwork as the Results backdrop. The track, outcome, elapsed time and comparison take priority. Keep the central car clear on phones and put normal results beside it in landscape. Official Cup verification, remaining restarts, ranked proof warnings and challenge replies stay visible when applicable. Only confirmed receipts supply mastery and XP.

Race details, standings and extra actions use one dialog with a dense sheet. Hide inactive sections from keyboard navigation and optical mounting. Returning from splits restores the initiating sheet and its focus. Sheet controls sample the visible sheet. Standings and times remain plain content. Nearby reactions stay available on the summary.

Tune Car after a race uses the Shop floor and equipped Garage artwork. Keep the budget and five stat controls visible before numeric details. Each stepper uses one shared glass group. Tap or slide a meter within the available budget, or use the stepper for a single point. Reset beside the budget requires confirmation and only restores the current draft. The single Race again action becomes Save & race after an edit. A failed save keeps the draft and blocks launch. Other Garage entry points keep their own save and restart behavior.
