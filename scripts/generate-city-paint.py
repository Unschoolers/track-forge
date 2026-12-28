#!/usr/bin/env python3
"""Generate repeatable seamless Cityscape brush artwork and the matching normals.

No model calls or online assets. Periodic fields, authored material palettes, and
a fixed seed keep iteration cheap. The normal generator is the shared pipeline.
"""
from pathlib import Path
import subprocess
import sys
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SIZE = 1024
Y, X = np.mgrid[:SIZE, :SIZE]
RNG = np.random.default_rng(31283)


def periodic_noise(span: int) -> np.ndarray:
    """Bilinear toroidal value noise (continuous at every tile edge)."""
    grid = RNG.normal(0, 1, (span, span))
    step = SIZE / span
    x, y = X / step, Y / step
    ix, iy = x.astype(int), y.astype(int)
    fx, fy = x - ix, y - iy
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a = grid[iy, ix] * (1 - fx) + grid[iy, (ix + 1) % span] * fx
    b = grid[(iy + 1) % span, ix] * (1 - fx) + grid[(iy + 1) % span, (ix + 1) % span] * fx
    return a * (1 - fy) + b * fy


def joint_distance(coordinate: np.ndarray, spacing: int) -> np.ndarray:
    phase = coordinate % spacing
    return np.minimum(phase, spacing - phase)


def finish(palette: tuple[int, int, int], value: np.ndarray) -> Image.Image:
    rgb = np.asarray(palette)[None, None, :] + value[:, :, None]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB")


def concrete() -> Image.Image:
    joint = np.minimum(joint_distance(X, 512), joint_distance(Y, 512))
    slab = RNG.normal(0, 3, (2, 2))[(Y // 512), (X // 512)]
    wear = periodic_noise(8) * 4 + periodic_noise(40) * 2
    aggregate = RNG.normal(0, 2.8, (SIZE, SIZE))
    seam = -35 * np.exp(-joint / 2.2) + 5 * np.exp(-((joint - 5) / 2) ** 2)
    return finish((157, 153, 145), wear + slab + aggregate + seam)


def brick() -> Image.Image:
    width, height = 128, 64
    row = Y // height
    offset = X + (row % 2) * (width // 2)
    horizontal = joint_distance(offset, width)
    vertical = joint_distance(Y, height)
    joint = np.minimum(horizontal, vertical)
    tile = RNG.normal(0, 8, (SIZE // height, SIZE // width))[row, (offset // width) % (SIZE // width)]
    wear = periodic_noise(16) * 5 + RNG.normal(0, 3, (SIZE, SIZE))
    seam = -28 * np.exp(-joint / 2) + 8 * np.exp(-((joint - 5) / 2) ** 2)
    color = np.asarray([155, 105, 82]) + (tile + wear + seam)[:, :, None]
    mortar = np.exp(-joint / 1.8)[:, :, None]
    rgb = color * (1 - mortar) + np.asarray([111, 108, 101]) * mortar
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB")


def asphalt() -> Image.Image:
    stains = periodic_noise(5) * 7 + periodic_noise(26) * 3
    grain = RNG.normal(0, 7, (SIZE, SIZE))
    patch = np.clip(periodic_noise(8) - 0.7, 0, 0.6) * 12
    return finish((106, 106, 106), stains + grain + patch)


def main() -> None:
    output = ROOT / "src/assets/environments/cityscape"
    for stem, material in (("concrete", concrete), ("brick-paving", brick), ("service-asphalt", asphalt)):
        path = output / f"{stem}.webp"
        material().save(path, quality=88, method=6)
        print(f"{path.name}: {SIZE}x{SIZE}, {path.stat().st_size} bytes")
    subprocess.run([sys.executable, str(ROOT / "scripts/generate-normal-maps.py"), "--city-paint"], check=True)


if __name__ == "__main__":
    main()
