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


def periodic_noise(span: int, rng: np.random.Generator = RNG) -> np.ndarray:
    """Bilinear toroidal value noise (continuous at every tile edge)."""
    grid = rng.normal(0, 1, (span, span))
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
    joint = np.minimum(joint_distance(warp(X, .34) + 64, 256), joint_distance(warp(Y, .34) + 64, 256))
    slab = RNG.normal(0, 5, (4, 4))[((Y + 64) % SIZE) // 256, ((X + 64) % SIZE) // 256]
    wear = periodic_noise(8) * 6 + periodic_noise(40) * 4 + periodic_noise(192) * 4
    aggregate = RNG.normal(0, 5.3, X.shape)
    chips = np.maximum(0, periodic_noise(105) * 4 + aggregate * .32)
    seam = -62 * np.exp(-joint / (3 + chips)) - 18 * np.exp(-joint / 36)
    pits = np.clip(periodic_noise(320) - 1.2, 0, 1) * 27
    crack = fractures()
    concrete = finish((155, 149, 137), wear + slab + aggregate + seam - 65 * crack - pits)
    vegetation = np.random.default_rng(813)
    damp = periodic_noise(12, vegetation) + .54 * periodic_noise(55, vegetation) + .25 * periodic_noise(240, vegetation)
    crevice = np.maximum(np.exp(-joint / 12), crack)
    moss = np.clip((damp + .22) * crevice * 1.35, 0, .88)
    leaves = np.array([80, 94, 44]) + (periodic_noise(194, vegetation) * 18 + aggregate * 2)[:, :, None]
    rgb = np.asarray(concrete) * (1 - moss[:, :, None]) + leaves * moss[:, :, None]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB")


def flagstones() -> tuple[np.ndarray, np.ndarray]:
    """The two closest jittered centers define each stone and its eroded rim."""
    cols, rows = 28, 35
    x, y = warp(X, .38) * cols / SIZE, warp(Y, .38) * rows / SIZE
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
    face = tone + periodic_noise(116) * 7 + periodic_noise(10) * 5
    rock = np.array([140, 134, 120]) + (face + 14 * np.exp(-((rim - 7) / 3) ** 2))[:, :, None]
    earth = np.array([61, 55, 43])
    rgb = earth + (rock - earth) * bevel[:, :, None]
    growth = periodic_noise(16) + .6 * periodic_noise(68) + .035 * grit
    grass = np.clip((growth - .28) * 2, 0, 1) * np.clip((9 + growth * 4 - rim) / 5, 0, 1)
    leaves = np.array([91, 112, 47]) + (grit * 2 + periodic_noise(232) * 14)[:, :, None]
    rgb += (leaves - rgb) * grass[:, :, None] + grit[:, :, None]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB")


def parking_lines() -> np.ndarray:
    """Nominal 25.6 x 45 world-unit bays per row, with a turning aisle between rows."""
    x = X + SIZE / 20
    y = Y % (SIZE // 2) - 256
    # Two back-to-back rows share a curb line. Leave one double-width bay per side.
    divider = joint_distance(x, SIZE / 10)
    stall = np.rint(x * 10 / SIZE).astype(int) % 10
    gaps = np.array([4, 8, 2, 6])
    wide = stall == gaps[Y // 256]
    line = (divider < 2.8) & (np.abs(y) <= 180) & ~wide
    return line | (np.abs(y) < 2.8)


def asphalt() -> Image.Image:
    grain = RNG.normal(0, 10, X.shape) + periodic_noise(220) * 6
    stains = periodic_noise(10) * 4 + periodic_noise(52) * 4
    repair = np.clip((periodic_noise(14) + periodic_noise(120) * .12 - 1.1) * 9, 0, 1)
    stripe = parking_lines()
    chalk = np.clip(.68 + periodic_noise(28) * .24 + periodic_noise(196) * .27 + grain * .026, 0, 1)
    wear = np.clip(.76 + periodic_noise(9) * .27 + periodic_noise(106) * .12, .05, 1)
    paint = stripe * chalk * wear * (1 - repair)
    chips = np.clip(periodic_noise(370) - 1.1, 0, 1) * 22
    crack = fractures()
    # Keep hairline fractures but suppress broad, recognizable dark clusters.
    # Sample across both tile edges to preserve the seamless repeat.
    nearby = sum(np.roll(crack, (dy, dx), axis=(0, 1))
                 for dy in (-9, 0, 9) for dx in (-9, 0, 9)) / 9
    crack = np.maximum(0, crack - 1.65 * nearby)
    base = stains + grain + chips - 6 * repair - 38 * crack
    rgb = np.array([88, 89, 89]) + base[:, :, None] + paint[:, :, None] * [142, 132, 106]
    weeds = np.clip((periodic_noise(31) + periodic_noise(160) * .45 - .48) * crack * 2, 0, 1)
    rgb += weeds[:, :, None] * [34, 54, 9]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB")


def main() -> None:
    output = ROOT / "src/assets/environments/cityscape"
    for stem, material in (("concrete", concrete), ("brick-paving", stone), ("service-asphalt", asphalt)):
        path = output / f"{stem}.webp"
        material().save(path, quality=71, method=6)
        print(f"{path.name}: {SIZE}x{SIZE}, {path.stat().st_size} bytes")
    subprocess.run([sys.executable, str(ROOT / "scripts/generate-normal-maps.py"), "--city-paint"], check=True)


if __name__ == "__main__":
    main()
