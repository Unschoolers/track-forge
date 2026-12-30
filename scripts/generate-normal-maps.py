#!/usr/bin/env python3
"""Offline candidate normal maps for Track Forge source artwork (Pillow required).

RGB encodes a unit normal, +X right, +Y up, +Z toward the camera.
Each atlas cell is processed separately; transparent gutters are neutral.
Material micro-relief is luminance-derived; water and vehicle normals use
independent procedural geometry, not color brightness.
"""
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
import argparse
import math

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ENVIRONMENTS = ("meadow", "desert", "cityscape", "kids-room")
SLEIGH_SOURCE = "seasonal/winter-legends-2026/car/santas-sleigh.webp"
Wrap = bool | tuple[bool, bool]
Relief = Literal["luminance", "detail", "wave"]
NEUTRAL = (128, 128, 255)
DETAIL_RADIUS = 4


@dataclass(frozen=True)
class Sheet:
    source: str
    columns: int
    rows: int
    max_cell: int
    strengths: tuple[float, ...]
    wrap: tuple[Wrap, ...]
    source_cell: tuple[int, int] | None = None
    relief: Relief = "luminance"


def source_sheets() -> tuple[Sheet, ...]:
    vehicles = tuple(Sheet(f"vehicles/{name}.webp", 1, 1, 384, (0.65,), (False,))
                     for name in ("blue", "red", "green", "yellow"))
    return (*world_sheets(), *vehicles, Sheet(SLEIGH_SOURCE, 1, 1, 384, (0.65,), (False,)))


def world_sheets() -> tuple[Sheet, ...]:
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
    return (*sheets, *grass_paint_sheets(), *city_brush_sheets(), *desert_brush_sheets(),
            *kids_room_paint_sheets(), *terrain_sheets(), *scenery_sheets())


def detail_sheet(source: str, columns: int, rows: int, source_cell: tuple[int, int],
                 max_cell: int, strength: float, wrap: Wrap, relief: Relief = "detail") -> Sheet:
    count = columns * rows
    return Sheet(f"{source}.webp", columns, rows, max_cell, (strength,) * count, (wrap,) * count,
                 source_cell, relief)


def terrain_sheets() -> tuple[Sheet, ...]:
    terrain = "environments/terrain"
    meadow = "environments/meadow"
    return (
        detail_sheet("environments/cityscape/setts", 1, 1, (256, 256), 128, .66, True),
        detail_sheet(f"{terrain}/water", 2, 2, (512, 512), 256, .4, True, "wave"),
        detail_sheet(f"{terrain}/slopes", 2, 2, (512, 512), 256, .32, True),
        detail_sheet(f"{terrain}/summits", 2, 2, (512, 512), 256, .33, True),
        detail_sheet(f"{terrain}/bridges", 2, 2, (256, 256), 256, .27, True),
        detail_sheet(f"{terrain}/patches", 2, 2, (256, 256), 256, .42, False),
        detail_sheet(f"{meadow}/water", 1, 1, (1024, 1024), 512, .35, True, "wave"),
        detail_sheet(f"{meadow}/materials", 2, 2, (96, 96), 96, .40, True),
        detail_sheet(f"{meadow}/patches", 2, 2, (64, 64), 64, .35, False),
        # Each environment has two directional strips that repeat along the road.
        detail_sheet("environments/shoulders", 8, 1, (64, 1024), 512, .32, (False, True)),
        detail_sheet("weather/snow-ground", 1, 1, (1024, 1024), 512, .48, True),
        detail_sheet("weather/snow-piles", 4, 4, (128, 128), 64, .32, False),
    )


def scenery_sheets() -> tuple[Sheet, ...]:
    # Row order follows sceneryBitmapArt.ts, including all directional views.
    layouts = (
        ("grass", 8, 2, .58), ("desert", 8, 2, .56), ("cityscape", 8, 2, .34),
        ("old-town", 4, 3, .34), ("downtown", 4, 2, .34), ("docks", 4, 3, .34),
        ("park", 4, 1, .34), ("festival", 4, 1, .34),
        ("woodland", 4, 4, .58), ("broadleaf", 4, 1, .58),
        ("desert-walls", 1, 1, .28),
        ("desert-habitat", 4, 4, .58), ("desert-strip", 4, 2, .34), ("desert-outposts", 4, 6, .34),
        ("kids-room", 8, 3, .4), ("bedroom", 4, 4, .4), ("plush", 4, 1, .4), ("shared", 8, 2, .58),
        ("house-views", 4, 3, .34), ("shelter-views", 4, 3, .34), ("tower-views", 4, 3, .34),
        ("bin-views", 4, 2, .34),
    )
    return tuple(detail_sheet(f"environments/scenery/{name}", columns, rows,
                              (192, 192) if name in {"old-town", "downtown", "docks"} else
                              (128, 128) if name in {"park", "festival"} else (256, 256),
                              96 if name in {"old-town", "downtown", "docks"} else
                              64 if name in {"park", "festival"} else 128,
                              strength, False)
                 for name, columns, rows, strength in layouts)


def grass_paint_sheets() -> tuple[Sheet, ...]:
    return tuple(Sheet(f"environments/meadow/{name}.webp", 1, 1, 512,
                       (strength,), (True,))
                 for name, strength in (("dry-grass", 1.25), ("soil", 1.15), ("gravel", 1.55)))


def city_paint_sheets() -> tuple[Sheet, ...]:
    ground = next(sheet for sheet in world_sheets() if sheet.source == "environments/cityscape/ground.webp")
    return (ground, *city_brush_sheets())


def city_brush_sheets() -> tuple[Sheet, ...]:
    return tuple(Sheet(f"environments/cityscape/{name}.webp", 1, 1, 512,
                       (strength,), (True,))
                 for name, strength in (("concrete", 1.0), ("brick-paving", 1.25), ("service-asphalt", .9)))


def desert_brush_sheets() -> tuple[Sheet, ...]:
    return tuple(Sheet(f"environments/desert/{name}.webp", 1, 1, 512, (strength,), (True,))
                 for name, strength in (("sandstone", 1.35), ("oasis", 1.15), ("terrazzo", .8)))


def kids_room_paint_sheets() -> tuple[Sheet, ...]:
    return tuple(detail_sheet(f"environments/kids-room/{name}", 1, 1, (512, 512), 256,
                              strength, True, "luminance")
                 for name, strength in (("hardwood", .82), ("knitted-wool", .55), ("quilt", .63)))


def encode_normal(dx: float, dy: float) -> tuple[int, int, int]:
    # Height rises with luminance. Image rows increase downwards.
    x, y = -dx, dy
    length = math.sqrt(x * x + y * y + 1)
    return tuple(round(127.5 * (component / length + 1))
                 for component in (x, y, 1))


def wrap_axes(wrap: Wrap) -> tuple[bool, bool]:
    return (wrap, wrap) if isinstance(wrap, bool) else wrap


def normal_cell(source: Image.Image, strength: float, wrap: Wrap, *, fine_detail: bool = False) -> Image.Image:
    if not math.isfinite(strength) or strength < 0:
        raise ValueError("Invalid normal-map strength")
    rgba = source.convert("RGBA")
    width, height = rgba.size
    wrap_x, wrap_y = wrap_axes(wrap)
    pixels = rgba.tobytes()
    opacity = pixels[3::4]
    # Keep transparent RGB out of the height field. A transparent neighbor
    # uses the center height, rather than introducing a silhouette cliff.
    luminance = [(.2126 * r + .7152 * g + .0722 * b) / 255
                 for r, g, b in zip(pixels[0::4], pixels[1::4], pixels[2::4], strict=True)]

    def sample(x: int, y: int, center: float) -> float:
        x = x % width if wrap_x else min(width - 1, max(0, x))
        y = y % height if wrap_y else min(height - 1, max(0, y))
        index = y * width + x
        alpha = opacity[index] / 255
        return center + (luminance[index] - center) * alpha

    output = []
    for y in range(height):
        for x in range(width):
            index = y * width + x
            alpha = opacity[index] / 255
            if alpha == 0:
                output.append(NEUTRAL)
                continue
            center = luminance[index]
            dx = sample(x + 1, y, center) - sample(x - 1, y, center)
            dy = sample(x, y + 1, center) - sample(x, y - 1, center)
            if fine_detail:
                # Remove the broad illumination trend. Surface shape comes from authored geometry.
                radius = DETAIL_RADIUS
                dx -= (sample(x + radius, y, center) - sample(x - radius, y, center)) / radius
                dy -= (sample(x, y + radius, center) - sample(x, y - radius, center)) / radius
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
                         strength: float, wrap: Wrap) -> Image.Image:
    if sheet.source.startswith("vehicles/") or sheet.source == SLEIGH_SOURCE:
        return vehicle_normal_cell(cell, Path(sheet.source).stem, strength)
    if sheet.relief == "wave" or (sheet.source.endswith("/polish.webp") and index == 0):
        return wave_normal_cell(cell, strength)
    return normal_cell(cell, strength, wrap, fine_detail=sheet.relief == "detail")


def build_sheet(source: Image.Image, sheet: Sheet) -> Image.Image:
    width, height = source.size
    if width % sheet.columns or height % sheet.rows:
        raise ValueError(f"Invalid atlas dimensions: {sheet.source}")
    cell_width, cell_height = width // sheet.columns, height // sheet.rows
    if sheet.source_cell is not None and (cell_width, cell_height) != sheet.source_cell:
        raise ValueError(f"Unexpected source cell dimensions: {sheet.source}")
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
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--grass-paint", action="store_true", help="Generate only Grass brush maps")
    scope.add_argument("--city-paint", action="store_true", help="Generate Cityscape pavement and brush maps")
    scope.add_argument("--world", action="store_true", help="Generate all environment and weather maps")
    args = parser.parse_args()
    sheets = source_sheets()
    if args.grass_paint:
        sheets = grass_paint_sheets()
    elif args.city_paint:
        sheets = city_paint_sheets()
    elif args.world:
        sheets = world_sheets()
    generate(args.assets, args.output, sheets)


if __name__ == "__main__":
    main()
