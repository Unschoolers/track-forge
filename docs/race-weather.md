# Race weather v1

Weather is an independent, optional presentation setting on RaceSetup, with clear as the default for legacy saves, cup and nearby races. Solo Race Setup exposes a compact icon button beside the existing lighting artwork in a 3:1 row. Both use the shared menu material; weather does not rebuild the lighting lens.

The domain registry in `src/domain/race/weather.ts` is the authority for supported weather IDs and visual properties (precipitation type/intensity, road wetness and lightning). Add future weather types there and implement any new precipitation presentation in the renderer; do not duplicate weather switches in the controller. Weather is not a Track field and is not part of shared-course identity or ghost timing. Last Race retains explicitly selected weather and rejects invalid IDs, while older records without the field remain valid.

## Storm presentation

Phaser owns an optional scene-scoped renderer. Clear creates no weather graphics. Rain uses screen-oriented strokes that follow camera rotation/zoom without rotating the rain relative to the screen. Rain coordinates and lightning pulses depend only on race elapsed time, not physics RNG; no timers or global event handlers. Graphics are reused, with a 30 Hz rain rebuild and a fixed 32/84 drop budget. Low uses fewer road glints. Reduced motion disables lightning and moving rain. A subtle blue exposure pulse (at most 9% alpha, once per 13 seconds) avoids full-white flashes. Grounded asphalt gets sparse world-anchored specular glints and warm streaks anchored to actual lamp positions at night, not mirror reflections or framebuffer sampling; bridges/jumps are excluded in v1. The race renderer owns and disposes every weather graphic. No track migration, new shader, or gameplay/AI changes.

## Verification and limitations

Run weather unit and component tests, typecheck, lint, build, complexity and UI material gates. Device checks: City Harbor day/night, Rally, Sandy Beach, camera rotation and dynamic zoom, restart, pause, return home, low/medium/high, reduced motion. Compare warm/first-run frame timing under equivalent storm and clear runs. Flyover parity, thunder/rain audio, physical grip, bridge wetness and snow are not part of v1. The first visual implementation uses stylized glints rather than accurate vehicle mirror reflections; verify art direction and readability on actual Android hardware before shipping. Reverting this PR removes the optional setting; existing track and ghost files are unaffected.
