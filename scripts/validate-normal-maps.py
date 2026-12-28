#!/usr/bin/env python3
"""Validate committed candidate normal maps and produce directional-light previews."""
import argparse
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


def inspect_sheet(asset_root, normal_root, sheet):
    path = normal_root / Path(sheet.source).with_suffix(".png")
    with Image.open(asset_root / sheet.source) as source:
        expected = maps.build_sheet(source, sheet)
        original = source.convert("RGBA")
    with Image.open(path) as loaded:
        if loaded.mode != "RGB" or loaded.size != expected.size:
            raise ValueError(f"Invalid mode or dimensions: {path}")
        normal = loaded.copy()
    pixels = np.asarray(normal)
    if not np.array_equal(pixels, np.asarray(expected)):
        raise ValueError(f"Not reproducible from current source: {path}")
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
        if neutral.size and not np.all(neutral == [128,128,255]):
            raise ValueError(f"Non-neutral transparent gutter: {path} cell {i}")
        mask = rgba[:,:,3] >= 128
        angles = np.degrees(np.arccos(np.clip(field[:,:,2] / np.linalg.norm(field, axis=2), -1, 1)))
        cell = {"index": i, "opaque_pixels": int(mask.sum()),
                "tilt_p50_deg": round(float(np.percentile(angles[mask], 50)), 2) if mask.any() else None,
                "tilt_p95_deg": round(float(np.percentile(angles[mask], 95)), 2) if mask.any() else None}
        if wrap:
            # Compare wrap-boundary change to ordinary neighboring texels.
            dx = np.linalg.norm(field[:,1:] - field[:,:-1], axis=2)
            dy = np.linalg.norm(field[1:] - field[:-1], axis=2)
            sx = np.linalg.norm(field[:,0] - field[:,-1], axis=1)
            sy = np.linalg.norm(field[0] - field[-1], axis=1)
            cell["edge_delta_mean"] = round(float((sx.mean() + sy.mean()) / 2), 4)
            cell["interior_delta_mean"] = round(float((dx.mean() + dy.mean()) / 2), 4)
        rows.append(cell)
    result = {"source": sheet.source, "size": list(normal.size), "png_bytes": path.stat().st_size,
              "rgba_bytes": normal.width * normal.height * 4,
              "max_unit_error": round(float(np.max(np.abs(lengths-1))), 5), "cells": rows}
    return result, diffuse, normal, vectors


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
    parser.add_argument("--grass-paint", action="store_true", help="Validate only the Grass brush materials")
    args = parser.parse_args()
    root = args.assets / "normal-maps"
    sheets = maps.grass_paint_sheets() if args.grass_paint else maps.source_sheets()
    expected = {Path(sheet.source).with_suffix(".png") for sheet in sheets}
    actual = {p.relative_to(root) for p in root.rglob("*.png")}
    missing = sorted(map(str, expected - actual))
    unexpected = [] if args.grass_paint else sorted(map(str, actual - expected))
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
        target = materials if source.startswith("environments/") and "/scenery/" not in source else sprites
        target.append(entry)
    montage(materials, args.output / "materials.jpg")
    if sprites:
        montage(sprites, args.output / "scenery-vehicles.jpg")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
