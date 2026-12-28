import type { SceneryPropKind } from './trackEnvironment.js'

/** Authored, renderer-independent scenery transforms. Missing values are legacy defaults. */
export interface SceneryTransform {
  readonly rotation?: number
  readonly scale?: number
  readonly variant?: SceneryVariant
  readonly facing?: SceneryFacing
}

export const SCENERY_VARIANTS = [1, 2, 3, 4] as const
export type SceneryVariant = (typeof SCENERY_VARIANTS)[number]
export const SCENERY_FACINGS = ['south', 'west', 'north', 'east'] as const
export type SceneryFacing = (typeof SCENERY_FACINGS)[number]

export const DIRECTIONAL_PROP_KINDS = [
  'city-house', 'city-bus-stop', 'city-building', 'city-trash-bin', 'kids-teddy', 'kids-dinosaur', 'kids-blocks',
] as const satisfies readonly SceneryPropKind[]
export type DirectionalPropKind = (typeof DIRECTIONAL_PROP_KINDS)[number]

export function isDirectionalPropKind(kind: unknown): kind is DirectionalPropKind {
  return DIRECTIONAL_PROP_KINDS.some(candidate => candidate === kind)
}

export const GRASS_SHRUB_RADIUS = 31
/** Default canopy width is twice the default shrub width. */
export const TREE_SIZE = GRASS_SHRUB_RADIUS * 4
export const MIN_SCENERY_SCALE = 0.5
export const MAX_SCENERY_SCALE = 1.5
export const SCENERY_SCALE_STEP = 0.05

export function normalizeSceneryTransform(item: { readonly rotation?: unknown; readonly scale?: unknown }): SceneryTransform | undefined {
  const { rotation, scale } = item
  if (rotation !== undefined && (typeof rotation !== 'number' || !Number.isFinite(rotation) || rotation < 0 || rotation > 360)) return undefined
  if (scale !== undefined && (typeof scale !== 'number' || !Number.isFinite(scale) || scale < MIN_SCENERY_SCALE || scale > MAX_SCENERY_SCALE)) return undefined
  return {
    ...(rotation && rotation !== 360 ? { rotation } : {}),
    ...(scale !== undefined && scale !== 1 ? { scale } : {}),
  }
}

export function isSceneryVariant(value: unknown): value is SceneryVariant {
  return SCENERY_VARIANTS.some(variant => variant === value)
}

export function authoredSceneryFacing(kind: unknown, value: unknown): SceneryFacing | undefined {
  return isDirectionalPropKind(kind) ? SCENERY_FACINGS.find(facing => facing === value) : undefined
}

/** Validate editor commands while keeping appearance out of the replay decoder. */
export function normalizeAuthoredSceneryTransform(
  item: Readonly<Partial<Record<keyof SceneryTransform, unknown>>>, kind?: string,
): SceneryTransform | undefined {
  const transform = normalizeSceneryTransform(item)
  if (!transform) return undefined
  const { variant } = item
  if (variant !== undefined && !isSceneryVariant(variant)) return undefined
  const facing = authoredSceneryFacing(kind, item.facing)
  if (item.facing !== undefined && facing === undefined) return undefined
  return { ...transform, ...(variant !== undefined ? { variant } : {}), ...(facing !== undefined ? { facing } : {}) }
}

export function sceneryScale(item: SceneryTransform): number {
  return item.scale ?? 1
}

export function sceneryRotation(item: SceneryTransform): number {
  return (item.rotation ?? 0) * Math.PI / 180
}

export function stepSceneryScale(scale: number, direction: -1 | 1): number {
  return Math.max(MIN_SCENERY_SCALE, Math.min(MAX_SCENERY_SCALE, Math.round((scale + direction * SCENERY_SCALE_STEP) * 100) / 100))
}

export type ScenerySelection = { readonly type: 'tree' | 'prop'; readonly index: number }

/** Half extent of the rotated square bitmap along either world axis. */
export function scenerySquareHalfExtent(radius: number, item: SceneryTransform): number {
  const angle = sceneryRotation(item)
  return radius * sceneryScale(item) * (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)))
}

/** Inverse rotation gives the same square footprint used by the artwork.
 * Margin is measured in world units (the caller converts its touch padding). */
export function scenerySquareContains(radius: number, item: SceneryTransform, dx: number, dy: number, margin = 0): boolean {
  const angle = sceneryRotation(item)
  const c = Math.cos(angle), s = Math.sin(angle)
  const half = radius * sceneryScale(item) + margin
  return Math.abs(dx * c + dy * s) <= half && Math.abs(-dx * s + dy * c) <= half
}
