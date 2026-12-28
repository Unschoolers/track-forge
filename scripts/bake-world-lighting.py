#!/usr/bin/env python3
"""Bake display-ready terrain, scenery and weather WebPs from paired artwork."""
import argparse
from hashlib import sha256
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image

SPEC = importlib.util.spec_from_file_location(
    "generate_normal_maps", Path(__file__).with_name("generate-normal-maps.py"))
assert SPEC and SPEC.loader
maps = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = maps
SPEC.loader.exec_module(maps)

CURVATURE_STRENGTH = .85
CURVATURE_LIMIT = .045
WATER_LIGHT_STRENGTH = .4
WATER_LIGHT_LIMIT = .03
# Matches WORLD_LIGHTING: opposite the southeast cast shadow, +Y toward north.
WORLD_SUN = np.array((-.783, .622, 1 / 1.55))
WORLD_SUN /= np.linalg.norm(WORLD_SUN)
SCENERY_RIM_OFFSET = 3
SCENERY_ALPHA_LIGHT_WEIGHT = .55
SCENERY_DETAIL_LIGHT_WEIGHT = .18
SCENERY_BRIGHTNESS_RESPONSE = .16
SCENERY_COLOR_SEPARATION = .12
WEBP_QUALITY = 94
WEBP_METHOD = 5


def bounded(indices, length, wrap):
    return indices % length if wrap else np.clip(indices, 0, length - 1)


def centered_derivative(component, coverage, axis, wrap):
    length = component.shape[axis]
    index = np.arange(length)
    before = bounded(index - 1, length, wrap)
    after = bounded(index + 1, length, wrap)
    negative = (component - np.take(component, before, axis)) * np.take(coverage, before, axis)
    positive = (np.take(component, after, axis) - component) * np.take(coverage, after, axis)
    return (positive + negative) / 2


def ambient_curvature(normals, coverage, wrap):
    wrap_x, wrap_y = maps.wrap_axes(wrap)
    dx = centered_derivative(normals[..., 0], coverage, 1, wrap_x)
    # The stored Y axis points up, while row indices increase downward.
    dy = centered_derivative(normals[..., 1], coverage, 0, wrap_y)
    return np.clip((dx - dy) * CURVATURE_STRENGTH, -CURVATURE_LIMIT, CURVATURE_LIMIT)


def water_light(normals):
    lengths = np.linalg.norm(normals, axis=2)
    dot = normals @ WORLD_SUN
    incidence = np.divide(dot, lengths, out=np.full_like(dot, WORLD_SUN[2]), where=lengths > 0)
    response = (np.maximum(0, incidence) - WORLD_SUN[2]) * WATER_LIGHT_STRENGTH
    return np.clip(response, -WATER_LIGHT_LIMIT, WATER_LIGHT_LIMIT)


def resample_axis(field, size, axis, wrap):
    length = field.shape[axis]
    if size == length:
        return field
    center = (np.arange(size) + .5) * length / size - .5
    before = np.floor(center).astype(int)
    mix = center - before
    if axis == 0:
        mix = mix[:, None]
    first = np.take(field, bounded(before, length, wrap), axis)
    second = np.take(field, bounded(before + 1, length, wrap), axis)
    return first + (second - first) * mix


def scenery_rim(pixels):
    """Port of shadeSceneryPixels, applied to a single isolated atlas cell."""
    height, width = pixels.shape[:2]
    x, y = np.arange(width), np.arange(height)
    west = bounded(x - SCENERY_RIM_OFFSET, width, False)
    east = bounded(x + SCENERY_RIM_OFFSET, width, False)
    north = bounded(y - SCENERY_RIM_OFFSET, height, False)
    south = bounded(y + SCENERY_RIM_OFFSET, height, False)
    nw = pixels[north[:, None], west].astype(float)
    se = pixels[south[:, None], east].astype(float)
    nw_luma = nw[..., 0] * .2126 + nw[..., 1] * .7152 + nw[..., 2] * .0722
    se_luma = se[..., 0] * .2126 + se[..., 1] * .7152 + se[..., 2] * .0722
    alpha = (se[..., 3] - nw[..., 3]) / 255
    detail = (nw_luma - se_luma) / 255
    response = alpha * SCENERY_ALPHA_LIGHT_WEIGHT + detail * SCENERY_DETAIL_LIGHT_WEIGHT
    brightness = 1 + response * SCENERY_BRIGHTNESS_RESPONSE
    color = response * SCENERY_COLOR_SEPARATION
    return apply_shade(pixels, np.stack((brightness + color, brightness, brightness - color), axis=2))


def apply_shade(pixels, multiplier):
    output = pixels.copy()
    rgb = pixels[..., :3]
    visible = pixels[..., 3] != 0
    output[..., :3][visible] = np.rint(np.clip((rgb * multiplier)[visible], 0, 255)).astype(np.uint8)
    return output


def cell_response(source, normal, wrap, wave):
    normals = (np.asarray(normal, dtype=float) - 128) / 127
    coverage = np.asarray(source.getchannel("A").resize(normal.size, Image.Resampling.BOX)) / 255
    response = water_light(normals) if wave else ambient_curvature(normals, coverage, wrap)
    wrap_x, wrap_y = maps.wrap_axes(wrap)
    horizontal = resample_axis(response, source.width, 1, wrap_x)
    return resample_axis(horizontal, source.height, 0, wrap_y)


def cell_size(image: Image.Image, sheet: maps.Sheet) -> tuple[int, int]:
    if image.width % sheet.columns or image.height % sheet.rows:
        raise ValueError(f"Invalid atlas geometry: {sheet.source}")
    return image.width // sheet.columns, image.height // sheet.rows


def bounds(index: int, columns: int, size: tuple[int, int]) -> tuple[int, int, int, int]:
    width, height = size
    left, top = index % columns * width, index // columns * height
    return left, top, left + width, top + height


def bake_sheet(source: Image.Image, normal: Image.Image, sheet: maps.Sheet) -> Image.Image:
    source_size = cell_size(source, sheet)
    normal_size = cell_size(normal, sheet)
    if sheet.source_cell is not None and source_size != sheet.source_cell:
        raise ValueError(f"Unexpected source cell size: {sheet.source}")
    scale = min(1, sheet.max_cell / max(source_size))
    if normal.mode != "RGB" or normal_size != tuple(max(1, round(side * scale)) for side in source_size):
        raise ValueError(f"Unexpected normal cell layout: {sheet.source}")
    pixels = source.convert("RGBA")
    result = Image.new("RGBA", pixels.size)
    scenery = sheet.source.startswith("environments/scenery/")
    for index, wrap in enumerate(sheet.wrap):
        region = bounds(index, sheet.columns, source_size)
        cell = pixels.crop(region)
        normal_cell = normal.crop(bounds(index, sheet.columns, normal_size))
        response = cell_response(cell, normal_cell, wrap, sheet.relief == "wave")
        colors = np.asarray(cell)
        if scenery:
            colors = scenery_rim(colors)
        shaded = apply_shade(colors, 1 + response[..., None])
        result.paste(Image.fromarray(shaded), region[:2])
    return result


def save_baked(image: Image.Image, target: Path) -> None:
    image.save(target, format="WEBP", quality=WEBP_QUALITY, alpha_quality=100, method=WEBP_METHOD)
    with Image.open(target) as encoded:
        if encoded.size != image.size or encoded.convert("RGBA").getchannel("A").tobytes() != image.getchannel("A").tobytes():
            raise ValueError(f"WebP encoding changed dimensions or alpha: {target}")


def bake_all(assets: Path, output: Path) -> None:
    manifest = {}
    source_bytes = baked_bytes = 0
    for sheet in (*maps.terrain_sheets(), *maps.scenery_sheets()):
        relative = Path(sheet.source)
        source_file = assets / relative
        normal_file = assets / "normal-maps" / relative.with_suffix(".png")
        baked_file = output / relative
        baked_file.parent.mkdir(parents=True, exist_ok=True)
        source_data = source_file.read_bytes()
        normal_data = normal_file.read_bytes()
        with Image.open(BytesIO(source_data)) as source, Image.open(BytesIO(normal_data)) as normal:
            baked = bake_sheet(source, normal, sheet)
        save_baked(baked, baked_file)
        baked_data = baked_file.read_bytes()
        contents = {"source": source_data, "normal": normal_data, "baked": baked_data}
        manifest[sheet.source] = {kind: sha256(data).hexdigest() for kind, data in contents.items()}
        source_size, baked_size = len(source_data), len(baked_data)
        source_bytes += source_size
        baked_bytes += baked_size
        print(f"{sheet.source}: {baked.width}x{baked.height}, {source_size} -> {baked_size} bytes")
    (output / "sources.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"Total: {source_bytes} -> {baked_bytes} bytes ({baked_bytes / source_bytes - 1:+.1%})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, default=maps.ROOT / "src/assets")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    bake_all(args.assets, args.output or args.assets / "baked")


if __name__ == "__main__":
    main()
