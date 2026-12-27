import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import type { Vector2 } from '@/domain/model'
import { HILL_FIELD_PADDING, HILL_FIELD_RGBA, HILL_FIELD_STEP, hillMaterialWeights, type HillMaterialWeights } from './hillMaterialField'

const CRAGS = {
  massScale: 54,
  ledgeScale: 22,
  fractureScale: 9,
  ledgeOffset: 12,
  fractureOffset: 28,
  faceSlopeThreshold: 0.36,
} as const

export interface HillCragSample extends HillMaterialWeights {
  readonly face: number
  readonly strataVariation: number
  readonly rimLight: number
  readonly footShadow: number
}

function unit(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function ease(value: number): number {
  const t = unit(value)
  return t * t * (3 - 2 * t)
}

function lattice(x: number, y: number): number {
  const hash = Math.imul(x, 0x45d9f3b) ^ Math.imul(y, 0x119de1f3)
  return (Math.imul(hash ^ hash >>> 16, 0x27d4eb2d) >>> 0) / 0xffffffff
}

function rockNoise(x: number, y: number, scale: number): number {
  const sx = x / scale
  const sy = y / scale
  const column = Math.floor(sx)
  const row = Math.floor(sy)
  const u = ease(sx - column)
  const v = ease(sy - row)
  const top = lattice(column, row) * (1 - u) + lattice(column + 1, row) * u
  const bottom = lattice(column, row + 1) * (1 - u) + lattice(column + 1, row + 1) * u
  return top * (1 - v) + bottom * v
}

/** Carve material inside the existing coverage. The larger masses vary cliff
 * width and the finer phase interrupts continuous strokes along grid edges. */
export function hillCragSample(weights: HillMaterialWeights, point: Vector2, facing: number, level: number): HillCragSample {
  const { coverage, slope } = weights
  if (coverage === 0 || (coverage === 1 && slope === 0)) {
    return { ...weights, face: 0, strataVariation: 0, rimLight: 0, footShadow: 0 }
  }
  const mass = rockNoise(point.x, point.y, CRAGS.massScale)
  const ledge = rockNoise(point.x + CRAGS.ledgeOffset, point.y, CRAGS.ledgeScale)
  const fracture = rockNoise(point.x, point.y + CRAGS.fractureOffset, CRAGS.fractureScale)
  const breakage = mass * 0.56 + ledge * 0.31 + fracture * 0.13
  const inset = 0.12 + breakage * 0.31
  const upper = level > 1
  const opaque = upper ? Math.min(coverage, ease((coverage - inset) / (0.81 - inset))) : coverage
  const shoulderStart = 0.48 + breakage * 0.35
  const shoulder = ease((coverage - 0.12) / 0.29) * (1 - ease((coverage - shoulderStart) / 0.20))
  const exposedSlope = ease((slope - CRAGS.faceSlopeThreshold + ledge * 0.25) / 0.47)
  const face = Math.max(exposedSlope * (0.55 + breakage * 0.45), shoulder * (upper ? breakage : breakage * 0.47))
  const lip = ease(1 - Math.abs(coverage - shoulderStart) / 0.24)
  const contact = ease(1 - Math.abs(coverage - inset - 0.16) / 0.24)
  return {
    ...weights,
    coverage: opaque,
    face: opaque > 0 ? face : 0,
    strataVariation: (ledge - 0.5) * 4.5,
    rimLight: lip * unit(facing) * (0.50 + fracture * 0.50),
    footShadow: contact * unit(-facing + 0.38) * (0.32 + mass * 0.68),
  }
}

export function hillCragField(field: Uint8ClampedArray, size: number, origin: Vector2, level: number): readonly HillCragSample[] {
  const samples: HillCragSample[] = []
  const { channels, alpha, max } = HILL_FIELD_RGBA
  const step = HILL_FIELD_STEP
  const startX = origin.x - HILL_FIELD_PADDING + step / 2
  const startY = origin.y - HILL_FIELD_PADDING + step / 2
  const sun = WORLD_LIGHTING.sunShadowDirection
  const alphaAt = (x: number, y: number): number => field[(y * size + x) * channels + alpha] ?? 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const across = alphaAt(Math.min(size - 1, x + 1), y) - alphaAt(Math.max(0, x - 1), y)
      const down = alphaAt(x, Math.min(size - 1, y + 1)) - alphaAt(x, Math.max(0, y - 1))
      const facing = (across * sun.x + down * sun.y) / max * 3
      const weights = hillMaterialWeights(field, (y * size + x) * channels)
      samples.push(hillCragSample(weights, { x: startX + x * step, y: startY + y * step }, facing, level))
    }
  }
  return samples
}
