# Nearby Party games

Open Multiplayer and host Hide & Ride or Hot Potato. Join party uses the same discovery list as Join Race. Two to eight devices play on the existing Nearby or local Wi-Fi transport. Everyone needs a Party-compatible build. These are unranked rooms with stock performance. No remote match service, persistent paint, verified scores, personal records, rewards or quest credit.

## Hide & Ride

The host can set timers before opening the lobby and again after **Play again**. Everyone sees the locked times in the lobby. Rematches keep the last settings until the host changes them.

- **Paint & hide** gives hiders 30, 60, 90 or 120 seconds. The default is 60.
- **Seeking time** offers the same four choices. **Auto** uses the starting roster to pick 60–120 seconds and is the default.

The setup shows each role separately. Open **How to score** for the points table, or **How to play** in the lobby for the rules and points. One seeded seeker waits without seeing any hiders. The others drive and camouflage their cars. Tap the brush to park and paint, select a swatch, then drag anywhere on the car, including the windows and lenses. Vehicle lights and their reflections stay off for both teams. Scenery lights stay on at night. Pinch to zoom. Fill and camouflage apply immediately, using the selected color or the last two colors. The eyedropper samples a tapped world pixel. Erase and undo correct a stroke. Done leaves the car parked until Drive is pressed. The clock runs throughout and a tag closes painting.

Hiders and seekers always get **Gas** and **Brake**, even with auto-accelerate enabled elsewhere. The game uses the manual control layout for this round and leaves saved preferences alone. The minimap shows the street, the generated scenery zones and your own car and heading. It never shows other players or honks. Painting hides the driving controls and minimap.

A cyan ring identifies each seeker. Tap an exposed part of a hider’s car for an immediate catch, or keep your car over theirs for one continuous second. A quick pass gives no clue. Caught hiders join the hunt. The round ends when the last hider is caught or time runs out. If anyone stays hidden, the hiders win as a team. Results mark surviving locations with the same letters as the scoreboard.

- Catch a hider for 15 points.
- Park within 90 units of a seeker for 2 points per full second, or within 180 units for 1.
- Stay hidden until time runs out for 20 points.

Honk to lure seekers closer. The horn gives no points. It pans with the listener’s screen, sounds brighter above the car and more muffled below it, and fades with distance. Drivers can honk once every two seconds.

## Shared arena

Every zone is open. Drive through the middle or park among the scenery. Only the outer fence stops your car. Both games use four zones for 2–6 players, five for 7 and six for 8. Every arena uses at least four different scenery styles. The layout stays fixed if someone leaves mid-round.

## Hot Potato

Choose a round of 30, 60, 90 or 120 seconds and a fuse range of 8–13, 14–20 or 21–30 seconds. The default is a 90-second round with 14–20 second fuses. The host picks seeded durations that fill the round exactly. Every fuse stays within the chosen range, including the last one. For example, a 30-second round with 21–30 second fuses has one 30-second fuse.

A red ring marks the carrier. Touch a rival to transfer the device, then wait two seconds before another pass. The fuse continues through transfers. Its separate countdown grows and pulses during the last three seconds, with a beep each second and red screen edges for the carrier. Reduced motion keeps the warning steady. Each detonation costs the carrier one point and everyone continues driving. The best score when the round ends wins. Ties share the win.

## Engineering notes

The host chooses a seed at lobby preparation and again on rematch. All devices reconstruct the same flat arena from the seed and starting roster. The zone footprints position scenery, paint and reveal-map landmarks. Only the outer bounds constrain driving and host position checks. Timber fences, concrete barriers, toy bricks or sandstone mark that perimeter using one small texture per arena.

Party uses protocol 15 so older clients with incompatible layouts or timers cannot join. Race and Drift retain their existing protocol versions. Drivers send their usual poses. Only the host scores tags, transfers, survival and proximity. It ignores stale or out-of-bounds measurements, removes prolonged dropouts from scoring, and sends a final reliable result. Guests stop waiting after ten seconds without a valid host state. The seeker device checks the car silhouette on press. The host checks the sender, round, sequence, roles, hunt clock and fresh positions, allowing up to 36 world units between the tapped point and the measured target center for movement and latency. Only the host receives guest taps. This trust model is for casual play with friends.

For a timed catch the host tracks each seeker and hider pair separately during the hunt. Their centers must stay within 16 world units. Separation, missing measurements or a sampling gap over 400 ms resets contact. No contact progress is sent to peers. Seekers draw above hiders, so tapping a seeker cannot pick a covered car.

The horn shares the normal effects volume and mute controls. The main tone pans in stereo while the second uses HRTF spatialization. Receivers tolerate up to 150 ms of arrival jitter without shortening the sender’s cooldown or advancing subsequent deadlines.

Live paint uses one 96 × 48 indexed layer with two rendering contracts. The default `body-mask` limits color to paintable panels and preserves stock glass, trim and highlights. Only Hide & Ride selects `hide-camouflage`, coloring the full car silhouette while preserving edge transparency. The editor and remote cars use the same contract. The mode selects coverage locally, so a paint packet cannot enable full coverage elsewhere.

Each paint update fits in one 3,652-byte control frame. A seven-byte header precedes 63 RGB colors and 4,608 six-bit indices including the stock color at index zero. Latest snapshots are coalesced at eight per second per driver. Each visible car reuses its texture until the encoded paint changes. Paint never writes to the Garage. The HUD uses live controls, the results table uses dense content and dialog shells use shared glass. No physics format or save migration is required. Revert the integrated change to remove the modes.
