# Wheeligans store kit

**Your track. Their problem.**

You built the track. You know every turn. So how did your friend beat you by half a second? Race their ghost and find out.

![Wheeligans feature artwork](Google-Play/Feature/01-Blueprint.jpg)

## Listing copy

[English](Copy/English.txt) · [Français canadien](Copy/Francais-Canada.txt) · [Image descriptions and frame timestamps](Alt-Text.csv)

The Wi-Fi line is for Android and Windows builds. Leave it out of a browser-only listing.

## Google Play

Pair the [512 × 512 icon](Google-Play/Icon-512.png) with the Blueprint feature. Its drafting lines become a drivable road, so it shows both building and racing. The mascot appears in the icon. Keep illustrated posters for social posts, and use captured gameplay for the screenshot gallery.

## itch.io

Lead with the [Rivalry cover](itch-io/00-Rivalry.jpg). The two cars, orange logo and helmeted rival stay legible at the 315 × 250 browse size. Use the [transparent page banner](Extras/itch-Banner.png) on a dark background. Start the gallery with images 05, 07, 06, 11 and 12.

## Trailers

[Landscape · 1920 × 1080](Videos/Landscape/Wheeligans-Landscape.m3u8) · [Vertical · 1080 × 1920](Videos/Vertical/Wheeligans-Vertical.m3u8) · [Four-second comparison](Videos/Wheeligans-Endings.mp4)

The blue coupe crosses the finish line before the animated Wheeligans logo appears at 27.13 seconds. Both 30-second trailers run at 60 fps and retain the original audio and “Your track. Their problem.” line.

The repository keeps each trailer as a local HLS playlist with fragmented MP4 media. Open the playlist in VLC after checking out the folder. Keep the media beside the playlist. To make standalone MP4s from these compact copies without re-encoding, run the following in `marketing/store` with FFmpeg installed.

```sh
ffmpeg -i Videos/Landscape/Wheeligans-Landscape.m3u8 -c copy -movflags +faststart Wheeligans-Landscape.mp4
ffmpeg -i Videos/Vertical/Wheeligans-Vertical.m3u8 -c copy -movflags +faststart Wheeligans-Vertical.mp4
```

Use the separately delivered full-quality MP4 masters for publication. Choose landscape for the Play listing and the itch.io page, and vertical for mobile promotion.

## Identity

[Transparent wordmark](Brand/Wheeligans-Logo.png) · [Mascot](Brand/Wheeligans-Icon.png) · [Video thumbnail](Extras/YouTube-Thumbnail.jpg)

## Campaign art

Build the track. Race the clock. Challenge your friends. Master every turn.

| Theme | Google Play feature | itch.io cover | Portrait poster |
| --- | --- | --- | --- |
| Rivalry | [1024 × 500](Google-Play/Feature/00-Rivalry.jpg) | [630 × 500](itch-io/00-Rivalry.jpg) | [Video thumbnail](Extras/YouTube-Thumbnail.jpg) |
| Blueprint | [1024 × 500](Google-Play/Feature/01-Blueprint.jpg) | [630 × 500](itch-io/01-Blueprint.jpg) | [1080 × 1920](Posters/01-Build-the-Track.jpg) |
| Midnight Harbor | [1024 × 500](Google-Play/Feature/02-Midnight-Harbor.jpg) | [630 × 500](itch-io/02-Midnight-Harbor.jpg) | [1080 × 1920](Posters/02-Race-the-Clock.jpg) |
| Kids Room | [1024 × 500](Google-Play/Feature/03-Kids-Room.jpg) | [630 × 500](itch-io/03-Kids-Room.jpg) | [1080 × 1920](Posters/03-Challenge-Your-Friends.jpg) |
| Winding Sands | [1024 × 500](Google-Play/Feature/04-Winding-Sands.jpg) | [630 × 500](itch-io/04-Winding-Sands.jpg) | [1080 × 1920](Posters/04-Master-Every-Turn.jpg) |

## Gameplay gallery

The first eight images are the recommended phone gallery. The final four are alternates. All were captured from the HUD-free promo cuts using the in-game camera.

| Frame | Orientation | Alt text |
| --- | --- | --- |
| [01](Google-Play/Gallery/01-Grid.jpg) | Portrait | Four cars launch over the checkered start line on a city straight. |
| [02](Google-Play/Gallery/02-After-Dark.jpg) | Portrait | Headlights sweep a wet harbor road as a green hatchback chases a blue coupe. |
| [03](Google-Play/Gallery/03-Kids-Room.jpg) | Portrait | Two cars speed past oversized crayons on a muddy track across a blue carpet. |
| [04](Google-Play/Gallery/04-Drift.jpg) | Portrait | A green hatchback leaves tire marks as it slides around a red and white curb. |
| [05](Google-Play/Gallery/05-Side-by-Side.jpg) | Landscape | A red muscle car with twin cream stripes runs neck and neck with a blue coupe. |
| [06](Google-Play/Gallery/06-Desert.jpg) | Landscape | Three cars race past cacti and sandstone on a desert circuit. |
| [07](Google-Play/Gallery/07-Harbor-Rain.jpg) | Landscape | A yellow pickup follows two cars around a lamplit harbor bend in the rain. |
| [08](Google-Play/Gallery/08-Bridge.jpg) | Landscape | A red muscle car races across a narrow bridge over turquoise water. |
| [09](Google-Play/Gallery/09-Harbor-Pack.jpg) | Portrait | Four cars bunch up between the trees and the harbor waterfront. |
| [10](Google-Play/Gallery/10-Sandstone.jpg) | Portrait | The red car leads two rivals up a straight between desert boulders. |
| [11](Google-Play/Gallery/11-Toy-Blocks.jpg) | Landscape | Blue and green cars race through mud past a pile of colorful wooden blocks. |
| [12](Google-Play/Gallery/12-Green-Apex.jpg) | Landscape | A green rally car hugs a striped curb with tire smoke trailing behind. |

See [Google Play preview assets](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en) and [itch.io project pages](https://itch.io/docs/creators/getting-started) for current dimensions.
