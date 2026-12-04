#!/usr/bin/env python3
"""Offline candidate normal maps for Track Forge source artwork (Pillow required).

RGB encodes a unit normal, +X right, +Y up, +Z toward the camera.
Each atlas cell is processed separately; transparent gutters are neutral.
These are luminance-derived micro-relief candidates, not geometric heights.
"""
from dataclasses import dataclass
from pathlib import Path
import argparse
import math

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ENVIRONMENTS = ("meadow", "desert", "cityscape", "kids-room")


@dataclass(frozen=True)
class Sheet:
    source: str
    columns: int
    rows: int
    max_cell: int
    strengths: tuple[float, ...]
    wrap: tuple[bool, ...]


def source_sheets() -> tuple[Sheet, ...]:
    sheets = []
    ground_strength = (1.3, 1.6, 0.8, 1.0)
    for environment, strength in zip(ENVIRONMENTS, ground_strength, strict=True):
        prefix = f"environments/{environment}"
        sheets.extend((
            Sheet(f"{prefix}/ground.webp", 1, 1, 512, (strength,), (True,)),
            Sheet(f"{prefix}/roads.webp", 3, 1, 256,
                  (0.8, 1.4, 0.35), (True, True, True)),
            Sheet(f"{prefix}/polish.webp", 2, 2, 256,
                  (0.3, 1.4, 0.7, 0.9), (True, True, False, True)),
        ))
    for name, columns in (("grass", 2), ("desert", 2), ("cityscape", 2),
                          ("kids-room", 3), ("shared", 2)):
        count = columns * 2
        sheets.append(Sheet(f"environments/scenery/{name}.webp", columns, 2,
                            128, (0.7,) * count, (False,) * count))
    for name in ("blue", "red", "green", "yellow", "yellow-vintage"):
        sheets.append(Sheet(f"vehicles/{name}.webp", 1, 1, 384,
                            (0.45,), (False,)))
    return tuple(sheets)


def encode_normal(dx: float, dy: float) -> tuple[int, int, int]:
    # Height rises with luminance. Image rows increase downwards.
    x, y = -dx, dy
    length = math.sqrt(x * x + y * y + 1)
    return tuple(round(127.5 * (component / length + 1))
                 for component in (x, y, 1))


def normal_cell(source: Image.Image, strength: float, wrap: bool) -> Image.Image:
    if not math.isfinite(strength) or strength < 0:
        raise ValueError("Invalid normal-map strength")
    rgba = source.convert("RGBA")
    width, height = rgba.size
    pixels = list(rgba.getdata())
    # Keep transparent RGB out of the height field. A transparent neighbor
    # uses the center height, rather than introducing a silhouette cliff.
    luminance = [(.2126 * r + .7152 * g + .0722 * b) / 255
                 for r, g, b, _ in pixels]

    def sample(x: int, y: int, center: float) -> float:
        if wrap:
            x, y = x % width, y % height
        else:
            x = min(width - 1, max(0, x))
            y = min(height - 1, max(0, y))
        index = y * width + x
        alpha = pixels[index][3] / 255
        return center + (luminance[index] - center) * alpha

    output = []
    for y in range(height):
        for x in range(width):
            index = y * width + x
            alpha = pixels[index][3] / 255
            center = luminance[index]
            dx = (sample(x + 1, y, center) - sample(x - 1, y, center))
            dy = (sample(x, y + 1, center) - sample(x, y - 1, center))
            output.append(encode_normal(dx * strength * alpha, dy * strength * alpha))
    result = Image.new("RGB", rgba.size)
    result.putdata(output)
    return result


def build_sheet(source: Image.Image, sheet: Sheet) -> Image.Image:
    width, height = source.size
    if width % sheet.columns or height % sheet.rows:
        raise ValueError(f"Invalid atlas dimensions: {sheet.source}")
    cell_width, cell_height = width // sheet.columns, height // sheet.rows
    scale = min(1, sheet.max_cell / max(cell_width, cell_height))
    size = (max(1, round(cell_width * scale)), max(1, round(cell_height * scale)))
    output = Image.new("RGB", (size[0] * sheet.columns, size[1] * sheet.rows))
    for index, (strength, wrap) in enumerate(zip(sheet.strengths, sheet.wrap, strict=True)):
        col, row = index % sheet.columns, index // sheet.columns
        cell = source.crop((col * cell_width, row * cell_height,
                            (col + 1) * cell_width, (row + 1) * cell_height))
        cell = cell.convert("RGBA").resize(size, Image.Resampling.LANCZOS)
        output.paste(normal_cell(cell, strength, wrap), (col * size[0], row * size[1]))
    return output


def generate(asset_root: Path, output_root: Path) -> None:
    for sheet in source_sheets():
        target = output_root / Path(sheet.source).with_suffix(".png")
        target.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(asset_root / sheet.source) as source:
            result = build_sheet(source, sheet)
        result.save(target, optimize=True)
        print(f"{sheet.source}: {result.width}x{result.height}, {target.stat().st_size} bytes")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, default=ROOT / "src/assets")
    parser.add_argument("--output", type=Path, default=ROOT / "src/assets/normal-maps")
    args = parser.parse_args()
    generate(args.assets, args.output)


if __name__ == "__main__":
    main()
