import type Phaser from 'phaser'
import { WORLD_ELEVATION } from '@/domain/config'
import type { CarId, Vector2 } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import { projectSunShadow, projectSunShadowOntoTerrain } from '@/phaser/rendering/lighting'
import type { RoadPath } from '@/domain/track/pathBuilder'
export { isVehicleAboveStructures } from '@/domain/race/trackContext'
import type { GhostPose } from '@/application/race/ghostReplay'
import { DEFAULT_PLAYER_IDENTITY, TOPPER_COLORS, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import { getVehicleArtwork, vehiclePaintColor, VEHICLE_VISUAL_SCALE, type VehicleArtwork } from '@/presentation/vehicleArtwork'

import { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import type { VehicleBodyPainter } from './vehicleSpriteRenderer'

export type VehicleGeometry = VehicleArtwork

export interface VehicleLightTransform {
  readonly headlights: readonly [Vector2, Vector2]
  readonly taillights: readonly [Vector2, Vector2]
  readonly angle: number
  readonly braking: boolean
  readonly car: CarId
}

export interface VehicleShadow {
  readonly center: Vector2
  readonly angle: number
  readonly width: number
  readonly length: number
  readonly alpha: number
}

type VehicleShadowPose = Pick<RaceVehicle, 'car' | 'x' | 'y' | 'z' | 'angle'>

// Effective height of the visible body above its wheels, in world units.
// This is art-only; vehicle.z describes the supporting surface, not the roof.
const VEHICLE_SHADOW_BODY_HEIGHT = { blue: 5, red: 5.5, green: 6.5, yellow: 8 } satisfies Record<CarId, number>
// Keep the stylized roof projection close to the tire footprint at race zoom.
const BODY_SHADOW_PROJECTION_SCALE = 0.3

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

function transform(point: Vector2, pose: Vector2 & { readonly angle: number }, scale: Vector2): Vector2 {
  const cosine = Math.cos(pose.angle)
  const sine = Math.sin(pose.angle)
  return {
    x: pose.x + point.x * scale.x * cosine - point.y * scale.y * sine,
    y: pose.y + point.x * scale.x * sine + point.y * scale.y * cosine,
  }
}

export function transformVehicleLights(
  car: CarId,
  pose: Vector2 & { readonly angle: number },
  braking: boolean,
  scale: Vector2 = { x: VEHICLE_VISUAL_SCALE, y: VEHICLE_VISUAL_SCALE },
): VehicleLightTransform {
  const geometry = getVehicleGeometry(car)
  return {
    headlights: [
      transform(geometry.headlights[0], pose, scale),
      transform(geometry.headlights[1], pose, scale),
    ],
    taillights: [
      transform(geometry.taillights[0], pose, scale),
      transform(geometry.taillights[1], pose, scale),
    ],
    angle: pose.angle,
    braking,
    car,
  }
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
  const center = night
    ? { x: vehicle.x + height * 0.18, y: vehicle.y + height * 0.26 }
    : receiverHeight === undefined && height > 2 && terrainSurface.contours.some(contour => contour.kind === 'hill')
      ? projectSunShadowOntoTerrain(vehicle, surfaceHeight + height + bodyHeight, terrainSurface).point
      : projectSunShadow(vehicle, height + bodyHeight)
  return {
    center,
    angle: vehicle.angle,
    // Match the actual sprite footprint; an undersized ellipse disappears under it.
    width: (bounds.height * 0.98 + separation * 5) * scale,
    length: (bounds.width * 0.98 + separation * 6) * scale,
    alpha: night ? 0.18 - separation * 0.05 : 0.27 - separation * 0.10,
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
      graphics.lineStyle(1.4, 0x101923, alpha)
      graphics.strokePath()
    }
  }
  graphics.fillStyle(0xeaf7ff, 0.95 * alpha)
  for (const lamp of artwork.headlights) graphics.fillCircle(lamp.x, lamp.y, 1.7)
  graphics.fillStyle(braking ? 0xff3038 : 0x5b1620, alpha)
  for (const lamp of artwork.taillights) graphics.fillCircle(lamp.x, lamp.y, braking ? 2.1 : 1.5)
}

export function renderVehicles(
  graphics: Phaser.GameObjects.Graphics,
  vehicles: readonly RaceVehicle[],
  path: RoadPath,
  painter?: VehicleBodyPainter,
): void {
  for (const vehicle of vehicles) {
    const { x: scaleX, y: scaleY } = vehicleScaleOnPath(vehicle, path)
    const painted = vehicle.player && painter?.drawPlayer
      ? painter.drawPlayer(vehicle.car, vehicle.x, vehicle.y, { angle: vehicle.angle, scaleX, scaleY, depth: graphics.depth, moving: Math.abs(vehicle.speed) > 5, speed: vehicle.speed })
      : painter?.draw(vehicle.car, vehicle.x, vehicle.y, { angle: vehicle.angle, scaleX, scaleY, depth: graphics.depth })
    if (painted && !vehicle.braking) continue
    graphics.save()
    graphics.translateCanvas(vehicle.x, vehicle.y)
    graphics.rotateCanvas(vehicle.angle)
    graphics.scaleCanvas(scaleX, scaleY)
    if (!painted) drawVehicleBody(graphics, vehicle.car, vehicle.braking, 1)
    else {
      graphics.fillStyle(0xff3038, 1)
      for (const lamp of getVehicleGeometry(vehicle.car).taillights) graphics.fillCircle(lamp.x, lamp.y, 2.1)
    }
    graphics.restore()
  }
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
  graphics.fillStyle(0x99ecff, 0.28)
  fillPolygon(graphics, geometry.body)
  graphics.fillStyle(0xe8fbff, 0.16)
  fillPolygon(graphics, geometry.cabin)
  graphics.restore()
}

/** Render a human opponent as a solid car. Nearby racing is non-colliding, not translucent. */
export function renderNearbyVehicle(
  graphics: Phaser.GameObjects.Graphics,
  pose: GhostPose,
  painter?: VehicleBodyPainter,
  shadows?: Phaser.GameObjects.Graphics,
): void {
  const scale = elevationVisualScale(pose.z)
  const painted = (pose.paint || pose.skin || pose.neonColor) && painter?.drawPaint
    ? painter.drawPaint(pose.car, pose.paint ?? 'factory', pose.x, { y: pose.y, angle: pose.angle, scaleX: scale, scaleY: scale, depth: graphics.depth, skinId: pose.skin, neonColor: pose.neonColor })
    : painter?.draw(pose.car, pose.x, pose.y, { angle: pose.angle, scaleX: scale, scaleY: scale, depth: graphics.depth })
  const shadow = painted && shadows ? shadows : graphics
  shadow.save()
  shadow.translateCanvas(pose.x, pose.y)
  shadow.rotateCanvas(pose.angle)
  shadow.scaleCanvas(VEHICLE_VISUAL_SCALE, VEHICLE_VISUAL_SCALE)
  shadow.fillStyle(0x050b11, 0.2)
  shadow.fillEllipse(2, 3, 34, 17)
  shadow.restore()
  graphics.save()
  graphics.translateCanvas(pose.x, pose.y)
  graphics.rotateCanvas(pose.angle)
  graphics.scaleCanvas(scale, scale)
  if (!painted) drawVehicleBody(graphics, pose.car, false)
  drawTopper(graphics, pose.identity ?? DEFAULT_PLAYER_IDENTITY)
  graphics.restore()
}

/** Draw above the roof in car-local coordinates; no physics or network updates. */
function drawTopper(graphics: Phaser.GameObjects.Graphics, identity: PlayerIdentity): void {
  graphics.lineStyle(2, 0x121923, 0.95)
  graphics.beginPath()
  graphics.moveTo(-3, -1)
  graphics.lineTo(-3, -14)
  graphics.strokePath()
  graphics.translateCanvas(-3, -15)
  graphics.fillStyle(0x101821, 1)
  graphics.fillCircle(0, 0, 7)
  graphics.fillStyle(TOPPER_COLORS[identity.color], 1)
  switch (identity.icon) {
    case 'star': {
      const points = Array.from({ length: 10 }, (_, index) => {
        const angle = index * Math.PI / 5 - Math.PI / 2
        const radius = index % 2 ? 2.7 : 6
        return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
      })
      fillPolygon(graphics, points)
      break
    }
    case 'flag':
      fillPolygon(graphics, [{ x: -4, y: -5 }, { x: 5, y: -3 }, { x: -4, y: 1 }])
      graphics.fillRect(-4, -5, 1.5, 11)
      break
    case 'bolt':
      fillPolygon(graphics, [{ x: 0, y: -6 }, { x: -4, y: 0 }, { x: -1, y: 0 },
        { x: -3, y: 6 }, { x: 5, y: -1 }, { x: 1, y: -1 }, { x: 4, y: -6 }])
      break
    case 'crown':
      fillPolygon(graphics, [{ x: -5, y: -3 }, { x: -3, y: 1 }, { x: 0, y: -5 },
        { x: 3, y: 1 }, { x: 5, y: -3 }, { x: 4, y: 5 }, { x: -4, y: 5 }])
      break
    case 'diamond':
      fillPolygon(graphics, [{ x: 0, y: -6 }, { x: 6, y: 0 }, { x: 0, y: 6 }, { x: -6, y: 0 }])
      break
    case 'ball':
      graphics.fillCircle(0, 0, 5)
      break
  }
}

export function renderPlayerTopper(
  graphics: Phaser.GameObjects.Graphics,
  pose: Pick<RaceVehicle, 'x' | 'y' | 'angle'>,
  identity: PlayerIdentity = DEFAULT_PLAYER_IDENTITY,
  scale: Vector2 = { x: VEHICLE_VISUAL_SCALE, y: VEHICLE_VISUAL_SCALE },
): void {
  graphics.save()
  graphics.translateCanvas(pose.x, pose.y)
  graphics.rotateCanvas(pose.angle)
  graphics.scaleCanvas(scale.x, scale.y)
  drawTopper(graphics, identity)
  graphics.restore()
}

/** Keep the player readable through an overhead deck without moving the car body. */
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
    center: { x: vehicle.x + Math.cos(vehicle.angle) * offset, y: vehicle.y + Math.sin(vehicle.angle) * offset },
    angle: vehicle.angle,
    width: bounds.height * 1.08 * scale,
    length: bounds.width * 1.02 * scale,
    alpha: 0.22,
  }
}

function drawVehicleShadow(graphics: Phaser.GameObjects.Graphics, shadow: VehicleShadow): void {
  graphics.save()
  graphics.translateCanvas(shadow.center.x, shadow.center.y)
  graphics.rotateCanvas(shadow.angle)
  graphics.fillStyle(0x020403, shadow.alpha)
  graphics.fillEllipse(0, 0, shadow.length, shadow.width)
  graphics.restore()
}

export function renderVehicleShadows(
  groundGraphics: Phaser.GameObjects.Graphics,
  bridgeGraphics: Phaser.GameObjects.Graphics,
  vehicles: readonly RaceVehicle[],
  path: RoadPath,
  night: boolean,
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
    const graphics = bridgeHeight === undefined ? groundGraphics : bridgeGraphics
    drawVehicleShadow(graphics, shadow)
    // Night already uses a close ambient shadow; do not double its opacity.
    const contact = night ? null : projectVehicleContactShadow(vehicle)
    if (contact) drawVehicleShadow(graphics, contact)
  }
}
