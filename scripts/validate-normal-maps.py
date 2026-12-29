#!/usr/bin/env python3
"""Validate committed candidate normal maps and produce directional-light previews."""
import argparse
from dataclasses import dataclass
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw

SPEC = importlib.util.spec_from_file_location("generate_normal_maps", Path(__file__).with_name("generate-normal-maps.py"))
assert SPEC and SPEC.loader
maps = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = maps
SPEC.loader.exec_module(maps)


@dataclass(frozen=True)
class AuthoredVehicleNormal:
    diffuse_size: tuple[int, int]
    normal_size: tuple[int, int]
    pixel_digest: str


# Preserve the reviewed Monster Truck map and the Vintage map from the
# earlier diffuse revision. Their original bakes are not generator recipes.
AUTHORED_VEHICLE_NORMALS = {
    "vehicles/green-monster-truck.webp": AuthoredVehicleNormal(
        (768, 611), (384, 306), "783f5976655a26d7067de514d8bbaa125e525380f06fc6d389b9901db0bd247e"),
    "vehicles/yellow-vintage.webp": AuthoredVehicleNormal(
        (768, 348), (256, 116), "571eb014546b05655e344f9fa0718af55b18e89fe98a32ddc73206e33884f343"),
}
WORLD_DIRECTORIES = {"environments", "weather"}


def read_normal(path, source, sheet, authored):
    expected = maps.build_sheet(source, sheet) if authored is None else None
    expected_size = expected.size if expected is not None else authored.normal_size
    with Image.open(path) as loaded:
        if loaded.mode != "RGB" or loaded.size != expected_size:
            raise ValueError(f"Invalid mode or dimensions: {path}")
        normal = loaded.copy()
    if authored is not None:
        if source.size != authored.diffuse_size or sha256(normal.tobytes()).hexdigest() != authored.pixel_digest:
            raise ValueError(f"Authored vehicle normal or diffuse size differs from the reviewed baseline: {path}")
    elif normal.tobytes() != expected.tobytes():
        raise ValueError(f"Not reproducible from current source: {path}")
    return normal


def inspect_sheet(asset_root, normal_root, sheet):
    path = normal_root / Path(sheet.source).with_suffix(".png")
    authored = AUTHORED_VEHICLE_NORMALS.get(sheet.source)
    with Image.open(asset_root / sheet.source) as source:
        normal = read_normal(path, source, sheet, authored)
        original = source.convert("RGBA")
    pixels = np.asarray(normal)
    vectors = pixels.astype(np.float32) / 127.5 - 1
    lengths = np.linalg.norm(vectors, axis=2)
    if np.max(np.abs(lengths - 1)) > .008 or np.min(vectors[:, :, 2]) < 0:
        raise ValueError(f"Invalid unit normals: {path}")
    cw, ch = normal.width // sheet.columns, normal.height // sheet.rows
    sw, sh = original.width // sheet.columns, original.height // sheet.rows
    diffuse = Image.new("RGBA", normal.size)
    rows = []
    for i, wrap in enumerate(sheet.wrap):
        x, y = i % sheet.columns, i // sheet.columns
        region = original.crop((x*sw, y*sh, (x+1)*sw, (y+1)*sh))
        region = region.resize((cw, ch), Image.Resampling.LANCZOS)
        diffuse.paste(region, (x*cw, y*ch))
        field = vectors[y*ch:(y+1)*ch, x*cw:(x+1)*cw]
        rgba = np.asarray(region)
        neutral = pixels[y*ch:(y+1)*ch, x*cw:(x+1)*cw][rgba[:,:,3] == 0]
        # Independently authored vehicle maps are pinned above to their reviewed pixels.
        if authored is None and neutral.size and not np.all(neutral == maps.NEUTRAL):
            raise ValueError(f"Non-neutral transparent gutter: {path} cell {i}")
        mask = rgba[:,:,3] >= 128
        angles = np.degrees(np.arccos(np.clip(field[:,:,2] / np.linalg.norm(field, axis=2), -1, 1)))
        cell = {"index": i, "opaque_pixels": int(mask.sum()),
                "tilt_p50_deg": round(float(np.percentile(angles[mask], 50)), 2) if mask.any() else None,
                "tilt_p95_deg": round(float(np.percentile(angles[mask], 95)), 2) if mask.any() else None}
        cell.update(wrap_metrics(field, wrap))
        rows.append(cell)
    result = {"source": sheet.source, "verification": "authored baseline" if authored else "reproduced",
              "size": list(normal.size), "png_bytes": path.stat().st_size,
              "rgba_bytes": normal.width * normal.height * 4,
              "max_unit_error": round(float(np.max(np.abs(lengths-1))), 5), "cells": rows}
    return result, diffuse, normal, vectors


def wrap_metrics(field, wrap):
    edges, interiors = [], []
    for axis, repeats in zip((1, 0), maps.wrap_axes(wrap), strict=True):
        if not repeats:
            continue
        texels = np.moveaxis(field, axis, 0)
        edges.append(np.linalg.norm(texels[0] - texels[-1], axis=-1).mean())
        interiors.append(np.linalg.norm(np.diff(texels, axis=0), axis=-1).mean())
    if not edges:
        return {}
    return {"edge_delta_mean": round(float(np.mean(edges)), 4),
            "interior_delta_mean": round(float(np.mean(interiors)), 4)}


def shade(diffuse, vectors, direction):
    rgba = np.asarray(diffuse).copy()
    light = np.array(direction, dtype=np.float32)
    light /= np.linalg.norm(light)
    normals = vectors / np.linalg.norm(vectors, axis=2, keepdims=True)
    factor = .45 + .8 * np.maximum(0, normals @ light)
    rgba[:,:,:3] = np.clip(rgba[:,:,:3].astype(np.float32) * factor[:,:,None], 0, 255).astype(np.uint8)
    return Image.fromarray(rgba)


def montage(entries, target):
    # Diagnostic previews only, not screenshots of Phaser.
    width, height = 1100, 150
    canvas = Image.new("RGB", (width, 35 + height * len(entries)), "#22262c")
    draw = ImageDraw.Draw(canvas)
    for i, title in enumerate(("Diffuse", "Normal", "Light NW", "Light SE")):
        draw.text((250 + i*210, 10), title, fill="white")
    for index, (result, diffuse, normal, vectors) in enumerate(entries):
        y = 35 + index*height
        draw.text((8,y+10), result["source"].replace("environments/","").replace(".webp",""), fill="white")
        draw.text((8,y+30), str(result["size"]), fill="#b8c5d1")
        for i, image in enumerate((diffuse, normal, shade(diffuse,vectors,(-.7,.7,.6)), shade(diffuse,vectors,(.7,-.7,.6)))):
            image = image.copy()
            image.thumbnail((200, 138), Image.Resampling.LANCZOS)
            pos = (250+i*210+(200-image.width)//2, y+(height-image.height)//2)
            if image.mode == "RGBA":
                canvas.paste(image, pos, image)
            else:
                canvas.paste(image, pos)
    canvas.save(target, quality=88)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, default=maps.ROOT / "src/assets")
    parser.add_argument("--output", type=Path, required=True)
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--grass-paint", action="store_true", help="Validate only the Grass brush materials")
    scope.add_argument("--city-paint", action="store_true", help="Validate Cityscape pavement and brush materials")
    scope.add_argument("--world", action="store_true", help="Validate only environment and weather maps")
    args = parser.parse_args()
    root = args.assets / "normal-maps"
    actual = {p.relative_to(root) for p in root.rglob("*.png")}
    if args.grass_paint:
        sheets = maps.grass_paint_sheets()
    elif args.city_paint:
        sheets = maps.city_paint_sheets()
    elif args.world:
        sheets = maps.world_sheets()
        actual = {p for p in actual if p.parts[0] in WORLD_DIRECTORIES}
    else:
        authored = tuple(maps.Sheet(source, 1, 1, data.normal_size[0], (0.0,), (False,))
                         for source, data in AUTHORED_VEHICLE_NORMALS.items())
        sheets = (*maps.source_sheets(), *authored)
    expected = {Path(sheet.source).with_suffix(".png") for sheet in sheets}
    missing = sorted(map(str, expected - actual))
    unexpected = [] if args.grass_paint or args.city_paint else sorted(map(str, actual - expected))
    if missing or unexpected:
        raise ValueError(f"Normal-map inventory mismatch. Missing {missing}, unexpected {unexpected}")
    entries = [inspect_sheet(args.assets, root, sheet) for sheet in sheets]
    args.output.mkdir(parents=True, exist_ok=True)
    report = {"sheets": len(entries), "png_bytes": sum(e[0]["png_bytes"] for e in entries),
              "rgba_bytes": sum(e[0]["rgba_bytes"] for e in entries),
              "maps": [e[0] for e in entries]}
    (args.output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    materials = []
    sprites = []
    for entry in entries:
        source = entry[0]["source"]
        target = materials if Path(source).parts[0] in WORLD_DIRECTORIES and "/scenery/" not in source else sprites
        target.append(entry)
    montage(materials, args.output / "materials.jpg")
    if sprites:
        montage(sprites, args.output / "scenery-vehicles.jpg")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
