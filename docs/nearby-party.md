# Nearby Party games

Open Multiplayer and host Hide & Ride or Hot Potato. Join party uses the same discovery list as Join Race. Two to eight devices play on the existing Nearby or local Wi-Fi transport. Everyone needs a Party-compatible build. These are unranked rooms with stock performance. No remote match service, persistent paint, verified scores, personal records, rewards or quest credit.

## Hide & Ride

Before opening the lobby, the host chooses 30, 60, 90 or 120 seconds to hide. The default is 60 seconds. Everyone sees the choice in the lobby and rematches keep it. The setup shows each role separately. Open **How to score** for the points table, or **How to play** in the lobby for the rules and points. One seeded seeker waits without seeing any hiders. The others drive and camouflage their cars. Tap the brush to park and paint, select a swatch, then drag anywhere on the car, including the windows and lenses. Vehicle lights and their reflections stay off for both teams. Scenery lights stay on at night. Pinch to zoom. Fill and camouflage apply immediately, using the selected color or the last two colors. The eyedropper samples a tapped world pixel. Erase and undo correct a stroke. Done leaves the car parked until Drive is pressed. The clock runs throughout and a tag closes painting.

A cyan ring identifies each seeker. The hunt lasts 60–120 seconds based on starting roster size. Tap a hider’s car to catch them. Driving through a car, dragging to steer and holding a touch do not count. The hider joins the seekers immediately and the finder earns 15 points. Catching the last hider ends the round. A stationary hider earns 2 points per full second within 90 units or 1 within 180. A honk can add up to 10 more inside 450 units and gives only an audible clue. Nearby horns pan with the listener’s screen, sound brighter above the car and more muffled below it, and fade with distance. Horn cooldown is two seconds in every mode. If a hider survives, hiders win as a team. Each survivor gets 20 points. Results mark the surviving locations with the same letters as the scoreboard. Individual points are separate from team victory.

## Shared arena

Every zone is open. Drive through the middle or park among the scenery. Only the outer fence stops your car. Both games use four zones for 2–6 players, five for 7 and six for 8. Every arena uses at least four different scenery styles. The layout stays fixed if someone leaves mid-round.

## Hot Potato

A red ring marks the carrier. Touch a rival to transfer the device, then wait two seconds before another pass. The fuse continues through transfers. Its separate countdown grows and pulses during the last three seconds, with a beep each second and red screen edges for the carrier. Reduced motion keeps the warning steady. Each detonation costs the carrier one point and everyone continues driving. The best score after 90 seconds wins. Ties share the win.

## Engineering notes

The host chooses a seed at lobby preparation and again on rematch. All devices reconstruct the same flat arena from the seed and starting roster. The zone footprints position scenery, paint and reveal-map landmarks. Only the outer bounds constrain driving and host position checks. Timber fences, concrete barriers, toy bricks or sandstone mark that perimeter using one small texture per arena.

Party uses protocol 15 so older clients with different layouts and blocked centers cannot join. Race and Drift retain their existing protocol versions. Drivers send their usual poses. Only the host scores tags, transfers, survival and proximity. It ignores stale or out-of-bounds measurements, removes prolonged dropouts from scoring, and sends a final reliable result. Guests stop waiting after ten seconds without a valid host state. The seeker device checks the car silhouette on press. The host checks the sender, round, sequence, roles, hunt clock and fresh positions, allowing up to 36 world units between the tapped point and the measured target center for movement and latency. Only the host receives guest taps. This trust model is for casual play with friends.

Live paint uses one 96 × 48 indexed layer with two rendering contracts. The default `body-mask` limits color to paintable panels and preserves stock glass, trim and highlights. Only Hide & Ride selects `hide-camouflage`, coloring the full car silhouette while preserving edge transparency. The editor and remote cars use the same contract. The mode selects coverage locally, so a paint packet cannot enable full coverage elsewhere.

Each paint update fits in one 3,652-byte control frame. A seven-byte header precedes 63 RGB colors and 4,608 six-bit indices including the stock color at index zero. Latest snapshots are coalesced at eight per second per driver. Each visible car reuses its texture until the encoded paint changes. Paint never writes to the Garage. The HUD uses live controls, the results table uses dense content and dialog shells use shared glass. No physics format or save migration is required. Revert the integrated change to remove the modes.
