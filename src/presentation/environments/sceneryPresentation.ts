import { sceneryScale, scenerySquareHalfExtent } from '@/domain/track/sceneryTransform'
import type { LightingMode } from '@/domain/model'
import type { SceneryProp, SceneryPropKind, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from './index'
import type { WorldBounds } from './groundTexture'
import type { SceneryArtDefinition, SceneryPrimitive } from './types'
import { getSceneryBitmap, sceneryPropSpriteKind, type PropSpriteKind, type SceneryBitmapResolver } from './sceneryBitmapArt'
import { canStandUpright, propOrientation } from './sceneryOrientation'
import type { SceneryViewProp } from './sceneryView'
import { sceneryGroundEffectsFor } from './sceneryGroundEffects'

function* visibleScenery(environmentId: TrackEnvironmentId, props: readonly SceneryViewProp[], bounds: WorldBounds): Generator<{ prop: SceneryViewProp; art: SceneryArtDefinition }> {
  const scenery = getTrackEnvironment(environmentId).scenery
  for (const prop of props) {
    const art = scenery[prop.kind]
    if (!art) continue
    // An upright quad can have any world heading during the lifetime of this window.
    const radius = canStandUpright(prop.kind) ? art.radius * sceneryScale(prop) * Math.SQRT2 : scenerySquareHalfExtent(art.radius, prop)
    if (prop.x + radius < bounds.left || prop.x - radius > bounds.right || prop.y + radius < bounds.top || prop.y - radius > bounds.bottom) continue
    yield { prop, art }
  }
}

interface SceneryOrientation { readonly rotation: number; readonly mirrored: boolean }

function translate(shape: SceneryPrimitive, prop: SceneryProp, { rotation, mirrored }: SceneryOrientation): SceneryPrimitive {
  const scale = sceneryScale(prop)
  const c = Math.cos(rotation), s = Math.sin(rotation)
  const facing = mirrored ? -1 : 1
  const transform = (point: { readonly x: number; readonly y: number }) => ({
    x: prop.x + scale * (facing * point.x * c - point.y * s),
    y: prop.y + scale * (facing * point.x * s + point.y * c),
  })
  return shape.kind === 'ellipse'
    ? { ...shape, ...transform(shape), radiusX: shape.radiusX * scale, radiusY: shape.radiusY * scale, rotation: facing * (shape.rotation ?? 0) + rotation }
    : { ...shape, points: shape.points.map(transform) }
}

export function buildSceneryPresentation(environmentId: TrackEnvironmentId, props: readonly SceneryViewProp[], lighting: LightingMode, bounds: WorldBounds): readonly SceneryPrimitive[] {
  const result: SceneryPrimitive[] = []
  for (const { prop, art } of visibleScenery(environmentId, props, bounds)) {
    const orientation = propOrientation(prop, sceneryPropSpriteKind(prop))
    for (const shape of art[lighting]) result.push(translate(shape, prop, orientation))
  }
  return result
}

export interface SceneryBitmapSprite extends SceneryOrientation {
  readonly kind: SceneryPropKind
  readonly frame: PropSpriteKind
  readonly image: HTMLCanvasElement | HTMLImageElement
  readonly x: number
  readonly y: number
  readonly size: number
  readonly upright: boolean
}

function isContactShadow(shape?: SceneryPrimitive): shape is Extract<SceneryPrimitive, { kind: 'ellipse' }> {
  return shape?.kind === 'ellipse' && shape.alpha !== undefined && shape.alpha < 1
}

/** One presentation plan for editor, race and Canvas flyover. Vector shapes
 * support pre-boot drawing, contact shadows and ground lighting. */
export function buildSceneryRenderPlan(
  environmentId: TrackEnvironmentId, props: readonly SceneryViewProp[],
  lighting: LightingMode, { bounds, resolveBitmap = getSceneryBitmap, appearanceFor = sceneryPropSpriteKind, isForeground, includeContactShadows = true, includeRoofShadows = false }: {
    bounds: WorldBounds
    resolveBitmap?: SceneryBitmapResolver | undefined
    appearanceFor?: ((prop: SceneryProp) => PropSpriteKind) | undefined
    isForeground?: ((kind: SceneryPropKind) => boolean) | undefined
    includeContactShadows?: boolean | undefined
    includeRoofShadows?: boolean | undefined
  },
): { readonly primitives: readonly SceneryPrimitive[]; readonly foregroundPrimitives: readonly SceneryPrimitive[]; readonly sprites: readonly SceneryBitmapSprite[] } {
  const primitives: SceneryPrimitive[] = []
  const foregroundPrimitives: SceneryPrimitive[] = []
  const sprites: SceneryBitmapSprite[] = []
  const appendGroundEffects = sceneryGroundEffectsFor(lighting, includeRoofShadows)
  for (const { prop, art } of visibleScenery(environmentId, props, bounds)) {
    const frame = appearanceFor(prop)
    const image = resolveBitmap(frame, lighting === 'night')
    const shapes = art[lighting]
    const orientation = propOrientation(prop, frame)
    const radius = art.radius * sceneryScale(prop)
    appendGroundEffects?.(primitives, prop, radius, orientation.rotation)
    // Existing art definitions place the soft contact shadow first.
    const shadow = shapes[0]
    const hasShadow = isContactShadow(shadow)
    if (!image) {
      appendVectorScenery({ prop, shapes, hasShadow, orientation }, { primitives, foregroundPrimitives }, isForeground, includeContactShadows)
      continue
    }
    if (hasShadow && includeContactShadows) primitives.push(translate(shadow, prop, orientation))
    sprites.push({ kind: prop.kind, frame, image, x: prop.x, y: prop.y, size: radius + radius, ...orientation })
  }
  return { primitives, foregroundPrimitives, sprites }
}

function appendVectorScenery(
  { prop, shapes, hasShadow, orientation }: { prop: SceneryProp; shapes: readonly SceneryPrimitive[]; hasShadow: boolean; orientation: SceneryOrientation },
  { primitives, foregroundPrimitives }: { primitives: SceneryPrimitive[]; foregroundPrimitives: SceneryPrimitive[] },
  isForeground: ((kind: SceneryPropKind) => boolean) | undefined,
  includeContactShadows: boolean,
): void {
  for (const [index, shape] of shapes.entries()) {
    const contactShadow = index === 0 && hasShadow
    if (contactShadow && !includeContactShadows) continue
    const target = isForeground?.(prop.kind) && !contactShadow ? foregroundPrimitives : primitives
    target.push(translate(shape, prop, orientation))
  }
}
