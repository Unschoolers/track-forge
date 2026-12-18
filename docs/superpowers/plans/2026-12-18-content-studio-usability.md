# Content Studio usability pass (PR #1063)

## Acceptance

Protect the owner’s work and existing bundled skins. Keep the shared game preview in view while editing. Use familiar content names and hide implementation IDs under Advanced. Do not change vehicle physics, stock-car visuals, player ownership, or seasonal release rules.

## Parallel implementation

- Editor and persistence: separate browsing from editing, protect unsaved drafts, disable mutations while importing, keep errors beside actions, and preserve the selected preview while making valid changes. Duplicate bundled artwork into a new identity without replacing the original.
- Library: searchable visual catalog, bounded thumbnail metadata, stable revision identity, date/state, and conditional page controls. Selecting a result opens the editor directly.
- Vehicle preview: real Garage art proportions and shadows; shared production track lighting for built-in artwork; day/night, rotation, braking, draggable mirrored lamp anchors, inherited defaults and numeric Advanced controls.
- Collectibles: validate actual strip/grid frame layout, display each cell correctly, and allow repeated shared reward reveals. Respect reduced motion.

## Integration and verification

Use Graphify's PR dependency review alongside direct reads of affected consumers and tests. Regression tests must cover the upload/save race, stale operations, existing bundled imports and IDs, discard protection, exact revision publication, sprite layouts, preview lifecycle and original stock-car defaults. Run the standards preflight, relevant API and component tests, and configured admin and game builds. Exercise the actual admin build on narrow portrait, ordinary mobile portrait, short landscape and desktop with an isolated fixture API. Review captured screenshots; do not make production catalog writes during QA.

Publication remains owner-catalog-only. Real production sign-in and physical Android rendering remain release checks.
