# Listening guide

The 16 WAVs here are original stereo synthesizer renders at 48 kHz, 16-bit PCM. They are audition masters with common peak headroom. Playing all of them at full scale will obscure the music. Start with the linear gains below at full effects volume. The sound clips are outside the shipping asset graph.

## Menu, garage and collection

| Sound | Gain | When to play |
| --- | ---: | --- |
| [Open](open.wav) | 0.057 | Enter Garage or Collection |
| [Switch](switch.wav) | 0.058 | Move to another choice. A small pitch change keeps repeated presses distinct |
| [Back](back.wav) | 0.048 | Leave the panel |
| [Paint](paint.wav) | 0.059 | Preview a new paint |
| [Garage lock](garage-lock.wav) | 0.115 | Save or equip succeeds. Withhold the catch on failure |
| [Card turn](card-turn.wav) | 0.067 | Flip to stats or start a reveal |
| [Legendary foil](legendary-foil.wav) | 0.112 | Layer with the first Legendary turn. Start both together. The accent is already 350 ms into the clip |

Keep the shared reveal in charge of skip, preview and rarity. A normal collection flip only gets the paper sound. The reveal accent follows the foil in the existing animation. Lower the music by up to 3 dB for the accent and let it return over 640 ms.

## Driving

| Sound | Gain | When to play |
| --- | ---: | --- |
| [Upshift](upshift.wav) | 0.064 | Gearbox upshift under load. Group rapid changes during boost |
| [Asphalt](asphalt.wav) | 0.025 | Loop with speed on street |
| [Grit](grit.wav) | 0.091 | Loop with speed on dirt |
| [Ice](ice.wav) | 0.033 | Loop with speed on ice, adding up to 0.022 with slip |
| [Tire slide](slide.wav) | 0.064 | Loop with slip, most prominent on asphalt |
| [Boost charge](boost-charge.wav) | 0.038 | Follow actual charge. The audition illustrates a continuous drift |
| [Boost ready](boost-ready.wav) | 0.078 | Once when charge reaches ready |
| [Boost release](boost-release.wav) | 0.144 | On ignition. The main surge lasts one second with a short tail |
| [Record](record.wav) | 0.106 | First place with a personal best |

The four surface and slip loops are two seconds long. Crossfade on surface changes, mute tire contact in flight and fade out on pause, restart or exit. In the audition the original Green engine stays in the mix and briefly drops 3.7 dB on selected shifts. Use the existing drift and gearbox state, including interrupted boosts. Do not infer charge from elapsed time.

## Comparing the mixes

Both examples use scripted events with the same music passage and inputs in each half. The reference uses the game’s Web Audio adapter at revision `7b6c15f`. Music starts at the default 35% setting and effects at 100%. Both halves are loudness matched before encoding.

- **Menu** — The second pass begins at 10.5 s. Listen for paint at 12.14 s, the catch at 12.89 s, a regular turn at 15.96 s and a Legendary reveal at 17.92 s.
- **Race** — The second pass begins at 13.5 s. Listen for the drift at 15.73 s, boost ready at 17.20 s, activation at 17.92 s, dirt at 19.65 s, ice at 22.73 s and the record at 24.75 s.

These are short edited examples. The driving sequence borrows the road order of Kids’ Room and compresses it into a few seconds. A full lap on hardware is still needed to judge fatigue, the boost timing and audibility on phone speakers.
