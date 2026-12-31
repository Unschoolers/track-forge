import type Phaser from 'phaser'
import { WORLD_ELEVATION } from '@/domain/config'
import { CAR_IDS, type CarId, type Vector2 } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import { projectSunShadow, projectSunShadowOntoTerrain } from '@/phaser/rendering/lighting'
import type { RoadPath } from '@/domain/track/pathBuilder'
export { isVehicleAboveStructures } from '@/domain/race/trackContext'
import type { NearbyVehiclePose } from '@/application/multiplayer/nearbyPoseSync'
import type { GhostPose } from '@/application/race/ghostReplay'
import { getVehicleArtwork, resolveVehicleLightAnchors, vehiclePaintColor, VEHICLE_VISUAL_SCALE, type VehicleArtwork, type VehicleLightAnchors } from '@/presentation/vehicleArtwork'

import { vehicleBitmapBounds, vehicleSkinBounds } from '@/presentation/vehicleBitmapArt'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { VehicleBodyPainter } from './vehicleSpriteRenderer'
import { vehicleBodyOverlap, type VehicleOverlapBody } from './vehicleBodyOverlap'

export type VehicleGeometry = VehicleArtwork

export interface VehicleLightTransform {
  readonly headlights: readonly [Vector2, Vector2]
  readonly taillights: readonly [Vector2, Vector2]
  readonly angle: number
  readonly braking: boolean
  readonly car: CarId
}

export interface VehicleShadow {
  readonly car: CarId
  readonly center: Vector2
  readonly angle: number
  readonly width: number
  readonly length: number
  readonly alpha: number
}

interface VehicleShadowPainter {
  draw(shadow: VehicleShadow, raised: boolean, viewport?: WorldBounds): void
}

type VehicleShadowPose = Pick<RaceVehicle, 'car' | 'x' | 'y' | 'z' | 'angle'>

// Effective height of the visible body above its wheels, in world units.
// This is art-only; vehicle.z describes the supporting surface, not the roof.
const VEHICLE_SHADOW_BODY_HEIGHT = { blue: 5, red: 5.5, green: 6.5, yellow: 8 } satisfies Record<CarId, number>
// Keep the stylized roof projection close to the tire footprint at race zoom.
const BODY_SHADOW_PROJECTION_SCALE = 0.3
const VEHICLE_SHADOW_OPACITY = { night: { base: .24, falloff: .07 }, day: { base: .29, falloff: .10 } } as const
const BODY_OUTLINE_WIDTH = 1.4
const VECTOR_TAILLIGHT_COLOR = { braking: 0xff3038, idle: 0x5b1620 }
const PLAYER_ART_MOTION_THRESHOLD = 5

export function getVehicleGeometry(car: CarId): VehicleGeometry {
  return getVehicleArtwork(car)
}


/** Top-down perspective cue: 7.5% per 24 world units, capped at level 3
 * (a bridge on level 2). Never feeds back into the simulation. */
export function elevationVisualScale(z: number): number {
  const levels = Number.isFinite(z) ? Math.max(0, Math.min(3, (z - WORLD_ELEVATION.baseHeight) / WORLD_ELEVATION.levelHeight)) : 0
  return VEHICLE_VISUAL_SCALE * (1 + levels * 0.075)
}

export function vehicleRenderScale(vehicle: RaceVehicle, clearance = 0): Vector2 {
  const liftHeight = vehicle.grounded ? 0 : Math.max(0, clearance)
  const pitch = vehicle.grounded ? -vehicle.landingIntensity : Math.max(-1, Math.min(1, vehicle.verticalVelocity / 35))
  const lift = vehicle.jumpFlight ? Math.min(0.26, liftHeight * 0.008) : Math.min(0.11, liftHeight * 0.012)
  // Keep the existing jump and suspension behavior; scale the supporting
  // elevation separately so airborne clearance is not counted twice.
  const scale = elevationVisualScale(vehicle.z - liftHeight)
  return {
    x: scale * (1 + lift - 0.12 * Math.abs(pitch)),
    y: scale * (1 + lift + 0.1 * Math.max(vehicle.landingIntensity * 0.55, Math.max(0, vehicle.suspensionCompression))),
  }
}

export function vehicleScaleOnPath(vehicle: RaceVehicle, path: RoadPath): Vector2 {
  return vehicleRenderScale(vehicle, vehicle.grounded ? 0 : Math.max(
    0, vehicle.z - path.roadSurface.at(vehicle.pathIndex, vehicle).height,
  ))
}

type LampPoint = { x: number; y: number }
export interface VehicleLightBuffer {
  headlights: [LampPoint, LampPoint]
  taillights: [LampPoint, LampPoint]
  angle: number
  braking: boolean
  car: CarId
}

export function transformVehicleLights(
  car: CarId,
  pose: Vector2 & { readonly angle: number },
  braking: boolean,
  scale: Vector2 = { x: VEHICLE_VISUAL_SCALE, y: VEHICLE_VISUAL_SCALE },
  skinOrOptions?: VehicleSkinId | { skin?: VehicleSkinId | undefined; override?: VehicleLightAnchors | undefined; buffer?: VehicleLightBuffer | undefined },
): VehicleLightBuffer {
  const options = typeof skinOrOptions === 'string' ? { skin: skinOrOptions } : skinOrOptions
  const geometry = resolveVehicleLightAnchors(car, options?.skin, options?.override)
  const out: VehicleLightBuffer = options?.buffer ?? {
    headlights: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
    taillights: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
    angle: pose.angle, braking, car,
  }
  const cosine = Math.cos(pose.angle)
  const sine = Math.sin(pose.angle)
  function transform(target: LampPoint, point: Vector2): void {
    target.x = pose.x + point.x * scale.x * cosine - point.y * scale.y * sine
    target.y = pose.y + point.x * scale.x * sine + point.y * scale.y * cosine
  }
  transform(out.headlights[0], geometry.headlights[0])
  transform(out.headlights[1], geometry.headlights[1])
  transform(out.taillights[0], geometry.taillights[0])
  transform(out.taillights[1], geometry.taillights[1])
  out.angle = pose.angle
  out.braking = braking
  out.car = car
  return out
}

export function projectVehicleShadow(
  vehicle: VehicleShadowPose & { readonly jumpFlight?: boolean; readonly grounded?: boolean },
  terrainSurface: TerrainSurface,
  night: boolean,
  receiverHeight?: number,
): VehicleShadow | null {
  const bounds = vehicleBitmapBounds(vehicle.car)
  const bodyHeight = VEHICLE_SHADOW_BODY_HEIGHT[vehicle.car] * BODY_SHADOW_PROJECTION_SCALE
  const surfaceHeight = receiverHeight ?? (vehicle.grounded && Number.isFinite(vehicle.z)
    ? vehicle.z : terrainSurface.heightAt(vehicle))
  const scale = elevationVisualScale(surfaceHeight)
  const height = vehicle.grounded ? 0 : Math.max(
    0,
    (Number.isFinite(vehicle.z) ? vehicle.z : surfaceHeight) - surfaceHeight,
  )
  const separation = Math.min(1, height / WORLD_ELEVATION.levelHeight)
  const opacity = VEHICLE_SHADOW_OPACITY[night ? 'night' : 'day']
  const center = night
    ? { x: vehicle.x + height * 0.18, y: vehicle.y + height * 0.26 }
    : receiverHeight === undefined && height > 2 && terrainSurface.contours.some(contour => contour.kind === 'hill')
      ? projectSunShadowOntoTerrain(vehicle, surfaceHeight + height + bodyHeight, terrainSurface).point
      : projectSunShadow(vehicle, height + bodyHeight)
  return {
    car: vehicle.car,
    center,
    angle: vehicle.angle,
    // Match the actual sprite footprint; an undersized ellipse disappears under it.
    width: (bounds.height * 0.98 + separation * 5) * scale,
    length: (bounds.width * 0.98 + separation * 6) * scale,
    alpha: opacity.base - separation * opacity.falloff,
  }
}

function tracePolygon(
  graphics: Phaser.GameObjects.Graphics,
  points: readonly Vector2[],
  offsetX = 0,
): void {
  const first = points[0]
  if (!first) return
  graphics.beginPath()
  graphics.moveTo(first.x + offsetX, first.y)
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index]
    if (point) graphics.lineTo(point.x + offsetX, point.y)
  }
  graphics.closePath()
}

function fillPolygon(
  graphics: Phaser.GameObjects.Graphics,
  points: readonly Vector2[],
  offsetX = 0,
): void {
  tracePolygon(graphics, points, offsetX)
  graphics.fillPath()
}

/** Draw the shared vector layers, including windows, fenders and pickup bed. */
function drawVehicleBody(
  graphics: Phaser.GameObjects.Graphics,
  car: CarId,
  braking: boolean,
  alpha = 1,
): void {
  const artwork = getVehicleArtwork(car)
  for (const layer of artwork.layers) {
    graphics.fillStyle(vehiclePaintColor(car, layer.tone), (layer.alpha ?? 1) * alpha)
    fillPolygon(graphics, layer.points)
    if (layer.outline) {
      graphics.lineStyle(BODY_OUTLINE_WIDTH, 0x101923, alpha)
      graphics.strokePath()
    }
  }
  graphics.fillStyle(0xeaf7ff, 0.95 * alpha)
  for (const lamp of artwork.headlights) graphics.fillCircle(lamp.x, lamp.y, 1.7)
  graphics.fillStyle(braking ? VECTOR_TAILLIGHT_COLOR.braking : VECTOR_TAILLIGHT_COLOR.idle, braking ? Math.max(MIN_BRAKE_LENS_OPACITY, alpha) : alpha)
  for (const lamp of artwork.taillights) graphics.fillCircle(lamp.x, lamp.y, braking ? 2.1 : 1.5)
}

const BRAKE_LENS = { depth: 2.2, span: 4.6, color: 0xff1629, coreDepth: 1, coreSpan: 3.4, coreColor: 0xffc5ac }
const LENS_CENTER = .5
const MIN_BRAKE_LENS_OPACITY = 0.72
const PLAYER_OVERLAP_FADE = 0.52
const RIVAL_OVERLAP_FADE = 0.35
const STOCK_BODY_BOUNDS = new Map(CAR_IDS.map(car => [car, vehicleBitmapBounds(car)]))

/** Conservative half-extents around the vehicle pose, including the stock
 * bitmap, all vector fallback layers, stroke joins and lit brake lenses. */
function stockBodyHalfExtents(car: CarId): Vector2 {
  const bitmap = vehicleBitmapBounds(car)
  let x = Math.max(Math.abs(bitmap.x), Math.abs(bitmap.x + bitmap.width))
  let y = bitmap.height / 2
  const artwork = getVehicleArtwork(car)
  for (const layer of artwork.layers) {
    // Canvas' default miter limit is ten line widths; retain that full envelope.
    const padding = layer.outline ? BODY_OUTLINE_WIDTH * 10 : 0
    for (const point of layer.points) {
      x = Math.max(x, Math.abs(point.x) + padding)
      y = Math.max(y, Math.abs(point.y) + padding)
    }
  }
  const lampPadding = Math.max(2.1, BRAKE_LENS.depth * LENS_CENTER, BRAKE_LENS.span * LENS_CENTER)
  for (const lamp of [...artwork.headlights, ...artwork.taillights]) {
    x = Math.max(x, Math.abs(lamp.x) + lampPadding)
    y = Math.max(y, Math.abs(lamp.y) + lampPadding)
  }
  return { x, y }
}

const STOCK_BODY_HALF_EXTENTS = new Map(CAR_IDS.map(car => [car, stockBodyHalfExtents(car)]))

/** Test the full rotated artwork quad against the already padded camera AABB.
 * A touching edge, invalid bound, or unknown viewport must remain visible. */
export function rotatedFootprintOutside(viewport: WorldBounds, position: Vector2, angle: number, halfLength: number, halfWidth: number): boolean {
  if (!Number.isFinite(viewport.left) || !Number.isFinite(viewport.right) ||
      !Number.isFinite(viewport.top) || !Number.isFinite(viewport.bottom) ||
      viewport.left > viewport.right || viewport.top > viewport.bottom) return false
  const cos = Math.abs(Math.cos(angle))
  const sin = Math.abs(Math.sin(angle))
  const halfX = cos * Math.abs(halfLength) + sin * Math.abs(halfWidth)
  const halfY = sin * Math.abs(halfLength) + cos * Math.abs(halfWidth)
  return position.x + halfX < viewport.left || position.x - halfX > viewport.right ||
    position.y + halfY < viewport.top || position.y - halfY > viewport.bottom
}

function skipOffscreenStockBody(vehicle: RaceVehicle, scale: Vector2, viewport?: WorldBounds, painter?: VehicleBodyPainter): boolean {
  if (vehicle.player || !viewport || (painter && !painter.skipStockBody)) return false
  const extent = STOCK_BODY_HALF_EXTENTS.get(vehicle.car)
  if (!extent || !rotatedFootprintOutside(viewport, vehicle, vehicle.angle, extent.x * scale.x, extent.y * scale.y)) return false
  // Keep the remaining bodies, paint reflections and ghosts at their exact depths.
  painter?.skipStockBody?.(vehicle.car)
  return true
}

// Vehicle-local +X points forward. Keep the bright strip across the bumper
// and let the additive night layer supply the surrounding light.
function paintBrakeLenses(graphics: Phaser.GameObjects.Graphics, anchors: readonly Vector2[], bodyOpacity: number): void {
  const { depth, span, coreDepth, coreSpan } = BRAKE_LENS
  const opacity = Math.max(MIN_BRAKE_LENS_OPACITY, bodyOpacity)
  graphics.fillStyle(BRAKE_LENS.color, opacity)
  for (const { x, y } of anchors) graphics.fillRect(x - depth * LENS_CENTER, y - span * LENS_CENTER, depth, span)
  graphics.fillStyle(BRAKE_LENS.coreColor, opacity)
  for (const { x, y } of anchors) graphics.fillRect(x - coreDepth * LENS_CENTER, y - coreSpan * LENS_CENTER, coreDepth, coreSpan)
}

function overlapBody(vehicle: RaceVehicle, scale: Vector2, skin?: VehicleSkinId): VehicleOverlapBody | undefined {
  const bounds = skin ? vehicleSkinBounds(vehicle.car, skin) : STOCK_BODY_BOUNDS.get(vehicle.car)
  return bounds && { vehicle, scale, bounds }
}

function rivalBodyOpacity(
  vehicle: RaceVehicle, scale: Vector2, vehicles: readonly RaceVehicle[], index: number, player: VehicleOverlapBody | undefined,
): number {
  if (vehicle.player || !vehicle.grounded || vehicles.length <= 1) return 1
  const body = overlapBody(vehicle, scale)
  if (!body) return 1
  let fade = player ? vehicleBodyOverlap(body, player) * PLAYER_OVERLAP_FADE : 0
  // Only the later sprite fades when two AI bodies cover each other.
  for (let earlier = 0; earlier < index && fade < RIVAL_OVERLAP_FADE; earlier++) {
    const other = vehicles[earlier]
    if (!other?.grounded || other.player) continue
    const earlierBody = overlapBody(other, vehicleRenderScale(other))
    if (earlierBody) fade = Math.max(fade, vehicleBodyOverlap(body, earlierBody) * RIVAL_OVERLAP_FADE)
  }
  return 1 - fade
}

export function renderVehicles(
  graphics: Phaser.GameObjects.Graphics,
  vehicles: readonly RaceVehicle[],
  path: RoadPath,
  painter?: VehicleBodyPainter,
  { playerSkin, viewport }: { playerSkin?: VehicleSkinId | undefined; viewport?: WorldBounds | undefined } = {},
): void {
  const player = vehicles.length > 1 ? vehicles.find(vehicle => vehicle.player && vehicle.grounded) : undefined
  const playerBody = player ? overlapBody(player, vehicleRenderScale(player), playerSkin) : undefined
  vehicles.forEach((vehicle, index) => {
    const scale = vehicleScaleOnPath(vehicle, path)
    if (skipOffscreenStockBody(vehicle, scale, viewport, painter)) return
    const opacity = rivalBodyOpacity(vehicle, scale, vehicles, index, playerBody)
    const pose = { angle: vehicle.angle, scaleX: scale.x, scaleY: scale.y, depth: graphics.depth }
    const painted = vehicle.player && painter?.drawPlayer
      ? painter.drawPlayer(vehicle.car, vehicle.x, vehicle.y, { ...pose, moving: Math.abs(vehicle.speed) > PLAYER_ART_MOTION_THRESHOLD, speed: vehicle.speed })
      : painter?.draw(vehicle.car, vehicle.x, vehicle.y, opacity < 1 ? { ...pose, opacity } : pose)
    if (painted && !vehicle.braking) return
    graphics.save()
    graphics.translateCanvas(vehicle.x, vehicle.y)
    graphics.rotateCanvas(vehicle.angle)
    graphics.scaleCanvas(scale.x, scale.y)
    if (!painted) drawVehicleBody(graphics, vehicle.car, vehicle.braking, opacity)
    else paintBrakeLenses(graphics, resolveVehicleLightAnchors(vehicle.car, vehicle.player ? playerSkin : undefined).taillights, opacity)
    graphics.restore()
  })
}

/** Draw a compact pair of exhaust flames in the same pose transform as the car. */
export function renderBoostFlames(
  graphics: Phaser.GameObjects.Graphics,
  vehicle: RaceVehicle,
  color: number,
  pulse = 0,
  clearance = 0,
): void {
  if (!vehicle.player || vehicle.driftBoost?.phase !== 'active') return
  const scale = vehicleRenderScale(vehicle, clearance)
  // Small exhaust backfires: a brighter ignition burst, then gentle intermittent flicker.
  const ignition = vehicle.driftBoost.remainingTicks >= 54
  const flicker = Math.min(1, Math.max(0, pulse))
  const pulseScale = ignition ? 1.1 : 0.45 + 0.45 * flicker
  graphics.save()
  graphics.translateCanvas(vehicle.x, vehicle.y)
  graphics.rotateCanvas(vehicle.angle)
  graphics.scaleCanvas(scale.x, scale.y)
  // Artwork owns each car's exhaust locations via its rear lamp anchors.
  // Local +X is the nose; each flame remains bounded to 9 local units.
  for (const exhaust of getVehicleGeometry(vehicle.car).taillights) {
    const x = exhaust.x - 1
    const y = exhaust.y
    graphics.fillStyle(color, ignition ? 0.95 : 0.55 + 0.3 * flicker)
    graphics.beginPath()
    graphics.moveTo(x, y - 2.2)
    graphics.lineTo(x - 8 * pulseScale, y)
    graphics.lineTo(x, y + 2.2)
    graphics.closePath()
    graphics.fillPath()
    graphics.fillStyle(0xffffff, ignition ? 0.85 : 0.5)
    graphics.beginPath()
    graphics.moveTo(x, y - 1)
    graphics.lineTo(x - 4.2 * pulseScale, y)
    graphics.lineTo(x, y + 1)
    graphics.closePath()
    graphics.fillPath()
  }
  graphics.restore()
}

/** Transparent reference lap. A ghost never enters physics or collisions. */
export function renderGhostVehicle(
  graphics: Phaser.GameObjects.Graphics,
  ghost: GhostPose,
  painter?: VehicleBodyPainter,
): void {
  const scale = elevationVisualScale(ghost.z)
  if (ghost.appearance && painter?.drawGhost?.(ghost, scale, graphics.depth)) return
  const geometry = getVehicleGeometry(ghost.car)
  graphics.save()
  graphics.translateCanvas(ghost.x, ghost.y)
  graphics.rotateCanvas(ghost.angle)
  graphics.scaleCanvas(scale, scale)
  graphics.fillStyle(0xbebebe, 0.42)
  fillPolygon(graphics, geometry.body)
  graphics.lineStyle(0.8, 0x707070, 0.9)
  graphics.strokePath()
  graphics.fillStyle(0xe8e8e8, 0.16)
  fillPolygon(graphics, geometry.cabin)
  graphics.restore()
}

/** Render a human opponent as a solid car. Nearby racing is non-colliding, not translucent. */
export function renderNearbyVehicle(
  graphics: Phaser.GameObjects.Graphics,
  pose: NearbyVehiclePose,
  painter?: VehicleBodyPainter,
  shadows?: VehicleShadowPainter,
  raised = false,
): void {
  const scale = elevationVisualScale(pose.z)
  const body = { angle: pose.angle, scaleX: scale, scaleY: scale, depth: graphics.depth }
  const painted = (pose.slot !== undefined || pose.paint || pose.skin || pose.neonColor) && painter?.drawPaint
    ? painter.drawPaint(pose.car, pose.paint ?? 'factory', pose.x, {
      ...body, y: pose.y, slot: pose.slot, skinId: pose.skin, neonColor: pose.neonColor,
    })
    : painter?.draw(pose.car, pose.x, pose.y, body)
  shadows?.draw(nearbyShadow(pose), raised)
  if (painted) return
  graphics.save()
  graphics.translateCanvas(pose.x, pose.y)
  graphics.rotateCanvas(pose.angle)
  graphics.scaleCanvas(scale, scale)
  drawVehicleBody(graphics, pose.car, false)
  graphics.restore()
}

/** Keep the player readable through overhead scenery or a deck without moving the car body. */
export function renderCoveredPlayerOutline(
  graphics: Phaser.GameObjects.Graphics,
  player: Pick<RaceVehicle, 'car' | 'x' | 'y' | 'angle'>,
  scale: Vector2 = { x: VEHICLE_VISUAL_SCALE, y: VEHICLE_VISUAL_SCALE },
): void {
  graphics.save()
  graphics.translateCanvas(player.x, player.y)
  graphics.rotateCanvas(player.angle)
  graphics.scaleCanvas(scale.x, scale.y)
  tracePolygon(graphics, getVehicleGeometry(player.car).body)
  graphics.lineStyle(4, 0x101820, 0.85)
  graphics.strokePath()
  graphics.lineStyle(2, 0xf4faff, 0.95)
  graphics.strokePath()
  graphics.restore()
}

/** Local ambient contact under the body, independent of sun direction. */
export function projectVehicleContactShadow(vehicle: VehicleShadowPose & { readonly grounded: boolean }): VehicleShadow | null {
  if (!vehicle.grounded) return null
  const bounds = vehicleBitmapBounds(vehicle.car)
  const scale = elevationVisualScale(vehicle.z)
  const offset = (bounds.x + bounds.width / 2) * scale
  return {
    car: vehicle.car,
    center: { x: vehicle.x + Math.cos(vehicle.angle) * offset, y: vehicle.y + Math.sin(vehicle.angle) * offset },
    angle: vehicle.angle,
    width: bounds.height * 1.12 * scale,
    length: bounds.width * 1.045 * scale,
    alpha: 0.5,
  }
}

const NEARBY_SHADOW = { x: 2, y: 3, length: 34, width: 17, alpha: .2 }

function nearbyShadow(pose: NearbyVehiclePose): VehicleShadow {
  const { x, y, length, width, alpha } = NEARBY_SHADOW
  const cos = Math.cos(pose.angle) * VEHICLE_VISUAL_SCALE
  const sin = Math.sin(pose.angle) * VEHICLE_VISUAL_SCALE
  return {
    car: pose.car,
    center: { x: pose.x + x * cos - y * sin, y: pose.y + x * sin + y * cos },
    angle: pose.angle, length: length * VEHICLE_VISUAL_SCALE, width: width * VEHICLE_VISUAL_SCALE, alpha,
  }
}

export function renderVehicleShadows(
  shadows: VehicleShadowPainter,
  vehicles: readonly RaceVehicle[],
  path: RoadPath,
  night: boolean,
  viewport?: WorldBounds,
): void {
  for (const vehicle of vehicles) {
    const support = vehicle.structureRunId === null
      ? undefined
      : path.roadSurface.at(vehicle.pathIndex, vehicle)
    const bridgeHeight = support?.structureRunId === vehicle.structureRunId &&
      vehicle.z >= support.height - 2
      ? support.height
      : undefined
    const shadow = projectVehicleShadow(vehicle, path.terrainSurface, night, bridgeHeight)
    if (!shadow) continue
    const shadowViewport = vehicle.player ? undefined : viewport
    shadows.draw(shadow, bridgeHeight !== undefined, shadowViewport)
    // Night already uses a close ambient shadow; do not double its opacity.
    const contact = night ? null : projectVehicleContactShadow(vehicle)
    if (contact) shadows.draw(contact, bridgeHeight !== undefined, shadowViewport)
  }
}
