#!/usr/bin/env python3
"""Offline candidate normal maps for Track Forge source artwork (Pillow required).

RGB encodes a unit normal, +X right, +Y up, +Z toward the camera.
Each atlas cell is processed separately; transparent gutters are neutral.
Material micro-relief is luminance-derived; water and vehicle normals use
independent procedural geometry, not color brightness.
"""
from dataclasses import dataclass
from pathlib import Path
import argparse
import math

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ENVIRONMENTS = ("meadow", "desert", "cityscape", "kids-room")
SLEIGH_SOURCE = "seasonal/winter-legends-2026/car/santas-sleigh.webp"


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
    ground_strength = (1.3, 1.6, 0.8, 0.45)
    for environment, strength in zip(ENVIRONMENTS, ground_strength, strict=True):
        prefix = f"environments/{environment}"
        sheets.extend((
            Sheet(f"{prefix}/ground.webp", 1, 1, 512, (strength,), (True,)),
            Sheet(f"{prefix}/roads.webp", 3, 1, 256,
                  (0.8, 1.4, 0.35), (True, True, True)),
            Sheet(f"{prefix}/polish.webp", 2, 2, 256,
                  (0.3, 1.4, 0.3 if environment == "kids-room" else 0.7, 0.9),
                  (True, True, False, True)),
        ))
    for name, columns, rows in (("grass", 2, 2), ("desert", 2, 2), ("cityscape", 2, 2),
                                ("kids-room", 3, 2), ("shared", 2, 3)):
        count = columns * rows
        sheets.append(Sheet(f"environments/scenery/{name}.webp", columns, rows,
                            128, (0.7,) * count, (False,) * count))
    for name in ("blue", "red", "green", "yellow", "yellow-vintage"):
        sheets.append(Sheet(f"vehicles/{name}.webp", 1, 1, 384,
                            (0.65,), (False,)))
    sheets.append(Sheet(SLEIGH_SOURCE, 1, 1, 384, (0.65,), (False,)))
    sheets.extend(grass_paint_sheets())
    return tuple(sheets)


def grass_paint_sheets() -> tuple[Sheet, ...]:
    return tuple(Sheet(f"environments/meadow/{name}.webp", 1, 1, 512,
                       (strength,), (True,))
                 for name, strength in (("dry-grass", 1.25), ("soil", 1.15), ("gravel", 1.55)))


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


def wave_normal_cell(source: Image.Image, strength: float) -> Image.Image:
    """Periodic, smooth wave slopes independent of baked water caustics."""
    width, height = source.size
    alpha = source.convert("RGBA").getchannel("A")
    result = Image.new("RGB", source.size)
    output = []
    for y in range(height):
        v = math.tau * (y + .5) / height
        for x in range(width):
            u = math.tau * (x + .5) / width
            a = 2 * u + v
            b = u - 3 * v + .7
            c = 4 * u - 2 * v + 1.3
            # Derivatives of three periodic sine waves in normalized UV.
            dx = .10 * math.cos(a) + .025 * math.cos(b) + .04 * math.cos(c)
            dy = .05 * math.cos(a) - .075 * math.cos(b) - .02 * math.cos(c)
            weight = strength * alpha.getpixel((x, y)) / 255
            output.append(encode_normal(dx * weight, dy * weight))
    result.putdata(output)
    return result


# Rounded body envelopes, based on the proportions of the top-down sprites.
# Values describe broad curvature, not painted features or exact panel shapes.
VEHICLE_PROFILES = {
    "blue": (.48, .88, .78),
    "red": (.42, .90, .72),
    "green": (.52, .86, .70),
    "yellow": (.34, .94, .85),
    "yellow-vintage": (.30, .92, .88),
    # Conservative broad curvature across the visible sleigh and rail envelope.
    "santas-sleigh": (.24, .74, .81),
}


def vehicle_normal_cell(source: Image.Image, car: str, strength: float) -> Image.Image:
    """Paint-independent rounded body approximation, masked by source alpha."""
    width, height = source.size
    alpha = source.convert("RGBA").getchannel("A")
    crown, longitudinal_radius, transverse_radius = VEHICLE_PROFILES[car]
    result = Image.new("RGB", source.size)
    output = []
    for y in range(height):
        v = (2 * (y + .5) / height - 1) / transverse_radius
        for x in range(width):
            u = (2 * (x + .5) / width - 1) / longitudinal_radius
            # A smooth rounded crown with bounded slopes, not a luminance bump.
            # The longitudinal slope is adjusted for the sprite aspect ratio.
            dx = -crown * math.tanh(1.6 * u) * height / width
            dy = -crown * math.tanh(1.6 * v)
            weight = strength * alpha.getpixel((x, y)) / 255
            output.append(encode_normal(dx * weight, dy * weight))
    result.putdata(output)
    return result


def material_normal_cell(cell: Image.Image, sheet: Sheet, index: int,
                         strength: float, wrap: bool) -> Image.Image:
    if sheet.source.startswith("vehicles/") or sheet.source == SLEIGH_SOURCE:
        return vehicle_normal_cell(cell, Path(sheet.source).stem, strength)
    if sheet.source.endswith("/polish.webp") and index == 0:
        return wave_normal_cell(cell, strength)
    return normal_cell(cell, strength, wrap)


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
        output.paste(material_normal_cell(cell, sheet, index, strength, wrap),
                     (col * size[0], row * size[1]))
    return output


def generate(asset_root: Path, output_root: Path, sheets: tuple[Sheet, ...]) -> None:
    for sheet in sheets:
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
    parser.add_argument("--grass-paint", action="store_true", help="Generate only Grass brush maps")
    args = parser.parse_args()
    generate(args.assets, args.output, grass_paint_sheets() if args.grass_paint else source_sheets())


if __name__ == "__main__":
    main()
