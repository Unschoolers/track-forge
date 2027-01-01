# Track Forge sound effects

Try listening with your phone face down. Can you tell when a part locks into place, when the car loses grip and when you earn something new?

These original effects play through Phaser’s shared Web Audio output. The [listening guide](Listening-guide.md) lists the events and mix levels.

## Direction

Give the controls the feel of a switch on a steering wheel. A single light click means you touched something. A lower catch means the change stuck. Keep the everyday sounds short enough to use repeatedly. Give the rare moments more room.

| Moment | Sound | Timing |
| --- | --- | --- |
| Browse | Dry switch with a short metal ring | Once per accepted choice |
| Equip in the garage | Ratchet and a solid catch | On successful equip |
| Turn a collected card | Thumb on the edge, air, then paper settling | Follow the turn, even on repeat inspection |
| Earn paint | A quick fan of cans and bright metal pings | Play one cue for the whole award, including ten spins |
| Earn a card and avatar | An accelerating shuffle, a punchy turn, then a higher answering chime | The reveal owns the timing. Skipping cuts the buildup and cancels pending accents |
| Drive | Rubber, loose grit and a smooth icy scrape | Follow speed, grip and surface contact. Leave space for the engine |
| Clip a cone in Drift or Race | A hollow plastic clack and a light tap, scaled by impact | Local driver only, at least 75 ms apart |
| Drift and boost | Rising tension, a small catch at full charge, then an air release | Separate ready from activation. Cut the release short if interrupted |

In scored Drift, a short pulse marks a qualified slide. A stronger double pulse replaces it when linking a bend raises the multiplier. A brief filtered hiss sounds when a quarter of a second remains to link the next corner. Recovery, a broken chain or a new scoring tick cancels a pending warning. These cues use the scoring clock and respect the existing sound and vibration settings.

On the road, vibration grows with lateral slip at speed. Curb strikes and landings take priority. A jump landing has a compression and rebound pulse, with a deeper, longer suspension sound on harder impacts.

Use one sound for each action. Replace the shared click wherever a dedicated sound takes over. Keep the existing eight wheel ticks on their current timing. Let boost, rewards and results have the foreground one at a time.

The six reward MP3s are original Track Forge effects synthesized for the paint and card animations. Filtered noise gives the cans their swish and the card its shuffle. Short pitch sweeps supply the impact, and detuned sine partials give the pings their metallic ring. Each cue is a separate stereo render with a short synthesized room tail. They use no external recordings or sample libraries.

For a listening test, compare on a phone speaker at a fixed volume with and without the soundtrack. Try a fast series of taps, a second card inspection and a failed equip before judging the mix.
