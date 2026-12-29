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


def warp(axis: np.ndarray, scale: float) -> np.ndarray:
    return axis + scale * (periodic_noise(16) * 6 + periodic_noise(64) * 2 + periodic_noise(256))


def fractures() -> np.ndarray:
    fault = np.abs(periodic_noise(5) + periodic_noise(24) * .16 + periodic_noise(128) * .04)
    return np.exp(-fault * 33) * np.clip(periodic_noise(6) + .35, 0, 1)


def concrete() -> Image.Image:
    joint = np.minimum(joint_distance(warp(X, .16) + 128, 512), joint_distance(warp(Y, .16) + 128, 512))
    slab = RNG.normal(0, 5, (2, 2))[((Y + 128) % SIZE) // 512, ((X + 128) % SIZE) // 512]
    wear = periodic_noise(8) * 6 + periodic_noise(40) * 4 + periodic_noise(192) * 4
    aggregate = RNG.normal(0, 6, X.shape)
    chips = np.maximum(0, periodic_noise(105) * 4 + aggregate * .32)
    seam = -62 * np.exp(-joint / (3 + chips)) - 18 * np.exp(-joint / 36)
    return finish((155, 149, 137), wear + slab + aggregate + seam - 72 * fractures())


def flagstones() -> tuple[np.ndarray, np.ndarray]:
    """The two closest jittered centers define each stone and its eroded rim."""
    cols, rows = 11, 14
    x, y = warp(X, .85) * cols / SIZE, warp(Y, .85) * rows / SIZE
    u, v = np.floor(x).astype(int), np.floor(y).astype(int)
    offsets = RNG.uniform(.08, .92, (2, rows, cols))
    shades = RNG.normal(0, 13, (rows, cols))
    first = second = np.full(X.shape, np.inf)
    tone = np.zeros(X.shape)
    for du in range(-2, 3):
        for dv in range(-2, 3):
            i, j = u + du, v + dv
            cell = (j % rows, i % cols)
            distance = (x - i - offsets[0][cell]) ** 2 + (y - j - offsets[1][cell]) ** 2
            tone = np.where(distance < first, shades[cell], tone)
            second = np.minimum(second, np.maximum(first, distance))
            first = np.minimum(first, distance)
    return (np.sqrt(second) - np.sqrt(first)) * 40, tone


def stone() -> Image.Image:
    rim, tone = flagstones()
    grit = periodic_noise(180) * 6 + RNG.normal(0, 6, X.shape)
    rim += grit * .12
    bevel = np.clip((rim - 1.5) / 5, 0, 1)
    face = tone + periodic_noise(48) * 7 + periodic_noise(10) * 5
    rock = np.array([140, 134, 120]) + (face + 14 * np.exp(-((rim - 7) / 3) ** 2))[:, :, None]
    earth = np.array([61, 55, 43])
    rgb = earth + (rock - earth) * bevel[:, :, None]
    growth = periodic_noise(10) + .6 * periodic_noise(40) + .035 * grit
    grass = np.clip((growth - .28) * 2, 0, 1) * np.clip((9 + growth * 4 - rim) / 5, 0, 1)
    leaves = np.array([91, 112, 47]) + (grit * 2 + periodic_noise(112) * 14)[:, :, None]
    rgb += (leaves - rgb) * grass[:, :, None] + grit[:, :, None]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB")


def asphalt() -> Image.Image:
    grain = RNG.normal(0, 10, X.shape) + periodic_noise(220) * 6
    stains = periodic_noise(6) * 6 + periodic_noise(38) * 4
    repair = np.clip((periodic_noise(6) + periodic_noise(72) * .09 - .94) * 16, 0, 1)
    # Leave a clear driving aisle alongside each row of three worn bays.
    divider = joint_distance(X + 75, SIZE / 3)
    stripe = ((divider < 7) & (Y >= 112) & (Y < 704)) | (np.abs(Y - 112) < 7)
    chalk = np.clip(.68 + periodic_noise(28) * .24 + periodic_noise(196) * .27 + grain * .026, 0, 1)
    paint = stripe * chalk * (1 - repair)
    base = stains + grain - 19 * repair - 65 * fractures()
    rgb = np.array([88, 89, 89]) + base[:, :, None] + paint[:, :, None] * [142, 132, 106]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB")


def main() -> None:
    output = ROOT / "src/assets/environments/cityscape"
    for stem, material in (("concrete", concrete), ("brick-paving", stone), ("service-asphalt", asphalt)):
        path = output / f"{stem}.webp"
        material().save(path, quality=76, method=6)
        print(f"{path.name}: {SIZE}x{SIZE}, {path.stat().st_size} bytes")
    subprocess.run([sys.executable, str(ROOT / "scripts/generate-normal-maps.py"), "--city-paint"], check=True)


if __name__ == "__main__":
    main()
