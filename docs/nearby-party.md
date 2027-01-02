# Nearby Party games

Open Multiplayer and host Hide & Ride or Hot Potato. Join party uses the same discovery list as Join Race. Two to eight devices play on the existing Nearby or local Wi-Fi transport. Everyone needs a Party-compatible build. These are unranked rooms with stock performance. No remote match service, persistent paint, verified scores, personal records, rewards or quest credit.

## Hide & Ride

One seeded seeker waits for 30 seconds without seeing any hiders. The others drive and camouflage their cars. Tap the brush to park and paint, select a swatch, then drag on the body. Pinch to zoom. Fill and camouflage apply immediately, using the selected color or the last two colors. The eyedropper samples a tapped world pixel. Erase and undo correct a stroke. Done leaves the car parked until Drive is pressed. The clock runs throughout and a tag closes painting.

A cyan ring identifies each seeker. The hunt lasts 60–120 seconds based on starting roster size. The host checks measured car centers. At 36 units or closer the hider joins the seekers, and the tagging driver earns 15 points. A stationary hider earns 2 points per full second within 90 units or 1 within 180. A honk can add up to 10 more inside 450 units and gives away the car with sound and a visible pulse. Horn cooldown is two seconds in every mode. If a hider survives, hiders win as a team. Each survivor gets 20 points. Results mark the surviving locations with the same letters as the scoreboard. Individual points are separate from team victory.

## Hot Potato

A red ring marks the carrier. Touch a rival to transfer the device, then wait two seconds before another pass. The fuse continues through transfers. Each detonation costs the carrier one point and everyone continues driving. The best score after 90 seconds wins. Ties share the win.

## Engineering notes

The host chooses a seed at lobby preparation and again on rematch. The starting roster determines the bounds, number of zone islands and driving space. All devices reconstruct the same flat arena using existing appearance layers. Solid cores prevent hiding inside the marked boundaries. Changes in the roster during a round leave geometry fixed.

Party uses protocol 13. Race and Drift retain their existing protocol versions. Drivers send their usual poses. Only the host scores tags, transfers, survival and proximity. It ignores stale or out-of-bounds measurements, removes prolonged dropouts from scoring, and sends a final reliable result. Guests stop waiting after ten seconds without a valid host state. This trust model is for casual play with friends.

Temporary paint is a bounded 64 × 32 indexed layer on the stock body mask. Latest snapshots are coalesced at eight per second per driver. Each visible car reuses its texture until the encoded paint changes. Paint never writes to the Garage. The HUD uses live controls, the results table uses dense content and dialog shells use shared glass. No physics format or save migration is required. Revert the integrated change to remove the modes.
