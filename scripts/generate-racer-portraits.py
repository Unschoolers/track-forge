#!/usr/bin/env python3
"""Generate static leaderboard portraits from the original racer art (Pillow)."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
AVATARS = ROOT / "src/assets/avatars"
OUTPUT = AVATARS / "portraits"
SIZE = 128

# Face-centered square: normalized center x, center y, side relative to source width.
# Each pose was reviewed independently; padding beyond the source is transparent.
FRAMING = {
    "blue": (.55, .15, .34),
    "blue-legendary": (.53, .14, .36),
    "red": (.48, .09, .34),
    "red-legendary": (.53, .13, .35),
    "green": (.53, .095, .34),
    "green-legendary": (.53, .135, .35),
    "yellow": (.54, .13, .35),
    "yellow-legendary": (.53, .135, .36),
}


def portrait(source, framing):
    x, y, scale = framing
    width, height = source.size
    side = round(width * scale)
    left = round(width * x - side / 2)
    top = round(height * y - side / 2)
    return source.convert("RGBA").crop((left, top, left + side, top + side)).resize(
        (SIZE, SIZE), Image.Resampling.LANCZOS
    )


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    preview = Image.new("RGB", (4 * 176, 2 * 168), "#101b29")
    draw = ImageDraw.Draw(preview)
    mask = Image.new("L", (SIZE, SIZE))
    ImageDraw.Draw(mask).ellipse((0, 0, SIZE - 1, SIZE - 1), fill=255)
    for index, (name, framing) in enumerate(FRAMING.items()):
        with Image.open(AVATARS / f"s1-{name}.webp") as source:
            image = portrait(source, framing)
        destination = OUTPUT / f"s1-{name}.webp"
        image.save(destination, "WEBP", quality=92, method=6)
        with Image.open(destination) as check:
            if check.size != (SIZE, SIZE) or check.format != "WEBP":
                raise ValueError(f"Invalid portrait: {destination}")
            decoded = check.convert("RGBA")
        x = (index // 2) * 176 + 24
        y = (index % 2) * 168 + 8
        ring = "#ffc76a" if name.endswith("-legendary") else "#8090a4"
        draw.ellipse((x - 3, y - 3, x + SIZE + 2, y + SIZE + 2), fill=ring)
        tile = Image.new("RGBA", decoded.size, "#31475d")
        tile.alpha_composite(decoded)
        preview.paste(tile.convert("RGB"), (x, y), mask)
        draw.text((x, y + SIZE + 9), name, fill="#f1f5fb")
    preview.save(ROOT / "racer-portrait-review.png")
    print(f"Generated {len(FRAMING)} {SIZE}x{SIZE} portraits")


if __name__ == "__main__":
    main()
