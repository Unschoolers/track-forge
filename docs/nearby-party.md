# Nearby Party games

Open Multiplayer and host Hide & Ride or Hot Potato. Join party uses the same discovery list as Join Race. Two to eight devices play on the existing Nearby or local Wi-Fi transport. Everyone needs a Party-compatible build. These are unranked rooms with stock performance. No remote match service, persistent paint, verified scores, personal records, rewards or quest credit.

## Hide & Ride

One seeded seeker waits for 30 seconds without seeing any hiders. The others drive and camouflage their cars. Tap the brush to park and paint, select a swatch, then drag anywhere on the car, including the windows and lenses. Vehicle lights and their reflections stay off for both teams. Scenery lights stay on at night. Pinch to zoom. Fill and camouflage apply immediately, using the selected color or the last two colors. The eyedropper samples a tapped world pixel. Erase and undo correct a stroke. Done leaves the car parked until Drive is pressed. The clock runs throughout and a tag closes painting.

A cyan ring identifies each seeker. The hunt lasts 60–120 seconds based on starting roster size. The host checks measured car centers. At 36 units or closer the hider joins the seekers, and the tagging driver earns 15 points. A stationary hider earns 2 points per full second within 90 units or 1 within 180. A honk can add up to 10 more inside 450 units and gives only an audible clue. Nearby horns pan with the listener’s screen, sound brighter above the car and more muffled below it, and fade with distance. Horn cooldown is two seconds in every mode. If a hider survives, hiders win as a team. Each survivor gets 20 points. Results mark the surviving locations with the same letters as the scoreboard. Individual points are separate from team victory.

## Hot Potato

A red ring marks the carrier. Touch a rival to transfer the device, then wait two seconds before another pass. The fuse continues through transfers. Its separate countdown grows and pulses during the last three seconds, with a beep each second and red screen edges for the carrier. Reduced motion keeps the warning steady. Each detonation costs the carrier one point and everyone continues driving. The best score after 90 seconds wins. Ties share the win.

## Engineering notes

The host chooses a seed at lobby preparation and again on rematch. The starting roster determines the bounds, number of zone islands and driving space. All devices reconstruct the same flat arena using existing appearance layers. Timber fences, concrete barriers, toy bricks or sandstone mark the edges and solid cores. All use a single small texture per arena beneath tall scenery. Their placement follows the existing collision geometry. Changes in the roster during a round leave geometry fixed.

Party uses protocol 13. Race and Drift retain their existing protocol versions. Drivers send their usual poses. Only the host scores tags, transfers, survival and proximity. It ignores stale or out-of-bounds measurements, removes prolonged dropouts from scoring, and sends a final reliable result. Guests stop waiting after ten seconds without a valid host state. This trust model is for casual play with friends.

Live paint uses one 64 × 32 indexed layer with two rendering contracts. The default `body-mask` limits color to paintable panels and preserves stock glass, trim and highlights. Only Hide & Ride selects `hide-camouflage`, coloring the full car silhouette while preserving edge transparency. The editor and remote cars use the same contract. The mode selects coverage locally, so a paint packet cannot enable full coverage elsewhere.

Latest snapshots are coalesced at eight per second per driver. Each visible car reuses its texture until the encoded paint changes. Paint never writes to the Garage. The HUD uses live controls, the results table uses dense content and dialog shells use shared glass. No physics format or save migration is required. Revert the integrated change to remove the modes.
