# Listening guide

The 16 original effects WAVs and six reward MP3s are original stereo synthesizer renders at 48 kHz. The WAVs use 16-bit PCM. The MP3s use 112 kbps to keep the six new cues under 100 KiB combined. The linear gains below apply at full effects volume. The menu bank loads on audio unlock and the race bank loads on countdown or first engine feedback.

## Menu, garage and collection

| Sound | Gain | When to play |
| --- | ---: | --- |
| [Open](open.wav) | 0.057 | Enter Garage or Collection |
| [Switch](switch.wav) | 0.058 | Move to another choice. A small pitch change keeps repeated presses distinct |
| [Back](back.wav) | 0.048 | Leave the panel |
| [Paint](paint.wav) | 0.059 | Apply or remove a paint finish successfully |
| [Garage lock](garage-lock.wav) | 0.115 | Save or equip succeeds. Withhold the catch on failure |
| [Card turn](card-turn.wav) | 0.067 | Flip to stats or start a reveal |
| [Legendary foil](legendary-foil.wav) | 0.112 | Layer with the first Legendary turn. Start both together. The accent is already 350 ms into the clip |

Keep the shared reveal in charge of skip, preview and rarity. A normal collection flip only gets the paper sound. The foil accent belongs to a simple turn. The longer celebration uses its own cues.

## Paint and card celebrations

| Sound | Gain | When to play |
| --- | ---: | --- |
| [Paint pop](paint-pop.mp3) | 0.078 | A regular paint award or a single spin |
| [Paint jackpot](paint-jackpot.mp3) | 0.102 | A weekly quest or a Super rare paint |
| [Paint batch](paint-batch.mp3) | 0.092 | One immediate award for all ten spins, regardless of rarity |
| [Card charge](reward-charge.mp3) | 0.078 | Start the shuffle when the card arrives. Release it on skip or removal |
| [Card flip](reward-flip.mp3) | 0.112 | Hit the turn 1.40 seconds into the celebration |
| [Avatar](reward-avatar.mp3) | 0.075 | Play the higher note 550 ms after the flip |

The music dips by 2 dB for the jackpot and 3 dB for the flip. The flip holds the dip through the avatar chime. Both return to the player's volume over 640 ms. Listen for a single fan sound on a multi-color award, then skip a pending card and confirm that its buildup ends without a win chord.

## Driving

| Sound | Gain | When to play |
| --- | ---: | --- |
| [Upshift](upshift.wav) | 0.021 | Light gearbox catch on loaded upshifts. Suppress during boost and group rapid changes |
| [Asphalt](asphalt.wav) | 0.025 | Loop with speed on street |
| [Grit](grit.wav) | 0.091 | Loop with speed on dirt |
| [Ice](ice.wav) | 0.033 | Loop with speed on ice, adding up to 0.022 with slip |
| [Tire slide](slide.wav) | 0.064 | Loop with slip, most prominent on asphalt |
| [Boost charge](boost-charge.wav) | 0.038 | Follow actual charge. The audition illustrates a continuous drift |
| [Boost ready](boost-ready.wav) | 0.078 | Once when charge reaches ready |
| [Boost release](boost-release.wav) | 0.144 | On ignition. The main surge lasts one second with a short tail |
| [Record](record.wav) | 0.106 | First place with a personal best |

The four surface and slip loops are two seconds long. Crossfade on surface changes, mute tire contact in flight and fade out on pause, restart or exit. Use the existing drift and gearbox state, including interrupted boosts. Do not infer charge from elapsed time.

### Engines

The race bank also holds four original engine loops generated with Sound. Each source was pitch-stabilized, equalized, level-matched and crossfaded at the loop seam. They are mono 24 kHz, 16-bit PCM WAVs. Phaser decodes each once and shares its buffer between the local player and the nearest audible opponent.

| Car | Sound | Gears | Power cut and return |
| --- | --- | ---: | ---: |
| Blue | Four-cylinder hatchback | 6 | 130 ms |
| Red | High-revving race V8 | 8 | 100 ms |
| Green | Uneven boxer exhaust | 7 | 120 ms |
| Yellow | Low pickup V8 | 5 | 160 ms |

During a launch, listen for a short interruption in power as the pitch falls, then a return to full load. A held pedal at constant speed should settle to a quieter tone. A throttle lift alone should leave the gear unchanged. Brake hard for a slower corner and listen for short rev matches. Try the same corner with an opponent alongside, then pause, resume and restart. Check that no opponent or shifting sound carries across the pause.

All shift timing uses the Web Audio clock. The audio gearbox reads speed, pedal and steering input and never writes to the simulation or replay.

## Track Editor music

Open a track from Home. The menu song should keep playing while **Felt and String** loads, then crossfade into it over 1.5 seconds. Opening the editor menu or changing tools should leave the song playing from the same position.

Tap **Drive** to hear the environment soundtrack. Return to **Edit** and listen for the editor song to fade back in where it left off. Exit to Home to hear the current menu song again. The Music slider controls all three.
