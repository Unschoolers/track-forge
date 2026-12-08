import { GROUND_TILE_SIZE, createGroundTileRandom } from './groundTexture'

export interface MeadowGroundMark {
  readonly x: number
  readonly y: number
  readonly radiusX: number
  readonly radiusY: number
  readonly color: number
  readonly alpha: number
}

const PATCH_PALETTES = {
  day: { mud: [0x76603b, 0xa58b56, 0xc0a16c], grass: [0x214a29, 0x557d32, 0x89a94c] },
  night: { mud: [0x302d22, 0x51432e, 0x685638], grass: [0x142f1c, 0x294b26, 0x476133] },
} as const

/** Decorative groundcover, not solid scenery: safe underneath an authored
 * road, water or collision prop. The existing padded tile cache bakes this
 * once; all lobes fit inside its 64-unit gutter, even at tile boundaries. */
export function meadowGroundPatches(variant: number, night: boolean): readonly MeadowGroundMark[] {
  const random = createGroundTileRandom(variant, 0x671ead)
  const marks: MeadowGroundMark[] = []
  const paint: GroundPainter = mark => { marks.push(mark) }
  const palette = PATCH_PALETTES[night ? 'night' : 'day']
  for (let patch = 0; patch < 4; patch++) {
    const x = random() * GROUND_TILE_SIZE
    const y = random() * GROUND_TILE_SIZE
    const rx = 19 + random() * 16
    const ry = 12 + random() * 12
    const angle = random() * Math.PI * 2
    const mud = patch === 0
    const colors = palette[mud ? 'mud' : 'grass']
    const shape = { x, y, rx, ry }
    paintPatchBase(shape, angle, colors, random, paint)
    paintPatchDetails(shape, { mud, flowers: patch === 1, night }, colors, random, paint)
  }
  return marks
}

type PatchShape = { x: number; y: number; rx: number; ry: number }
type PatchColors = readonly [number, number, number]
type GroundPainter = (mark: MeadowGroundMark) => void
type PatchMaterial = { mud: boolean; flowers: boolean; night: boolean }

function paintPatchBase(
  { x, y, rx, ry }: PatchShape, angle: number,
  [shadow, mid]: PatchColors, random: () => number, paint: GroundPainter,
): void {
  // Overlapping soft-edged lobes form irregular patches instead of stamps.
  paint({ x, y, radiusX: rx + 5, radiusY: ry + 5, color: shadow, alpha: 0.2 })
  for (let lobe = 0; lobe < 7; lobe++) {
    const a = angle + lobe * Math.PI * 2 / 7
    const px = x + Math.cos(a) * rx * 0.48
    const py = y + Math.sin(a) * ry * 0.48
    paint({ x: px, y: py, radiusX: rx * (0.38 + random() * 0.2), radiusY: ry * (0.38 + random() * 0.2), color: shadow, alpha: 0.34 })
    paint({ x: px - 2, y: py - 2, radiusX: rx * 0.37, radiusY: ry * 0.4, color: mid, alpha: 0.58 })
  }
}

function paintPatchDetails(
  { x, y, rx, ry }: PatchShape, material: PatchMaterial,
  [shadow, mid, light]: PatchColors, random: () => number, paint: GroundPainter,
): void {
  for (let blade = 0; blade < 28; blade++) {
    const a = random() * Math.PI * 2
    const r = Math.sqrt(random())
    const px = x + Math.cos(a) * rx * r
    const py = y + Math.sin(a) * ry * r
    if (material.mud) {
      paint({ x: px, y: py, radiusX: 0.7 + random() * 1.8, radiusY: 0.6 + random() * 1.1, color: blade % 3 ? light : shadow, alpha: 0.48 })
    } else {
      paint({ x: px + 1, y: py + 1, radiusX: 2.6, radiusY: 3.8, color: shadow, alpha: 0.65 })
      paint({ x: px, y: py - 1, radiusX: 1.4 + random(), radiusY: 2.8 + random() * 2, color: blade % 3 ? mid : light, alpha: 0.84 })
    }
    if (material.flowers && blade % 3 === 0) paintFlower(px, py, blade, material.night, paint)
  }
}

function paintFlower(px: number, py: number, blade: number, night: boolean, paint: GroundPainter): void {
  const petal = night ? 0xc4c6a0 : (blade % 2 ? 0xffe9a1 : 0xfff2db)
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 2 / 5
    paint({ x: px + Math.cos(a) * 1.7, y: py + Math.sin(a) * 1.7, radiusX: 1.15, radiusY: 1.15, color: petal, alpha: 0.94 })
  }
  paint({ x: px, y: py, radiusX: 0.9, radiusY: 0.9, color: night ? 0xa58a46 : 0xe5b641, alpha: 1 })
}
