import { clamp } from '@/domain/geometry/math'
import type { CarId, Vector2 } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'
import { VEHICLE_VISUAL_SCALE } from './vehicleArtwork'
import { vehicleBitmapBounds } from './vehicleBitmapArt'

export type ConeCar = Pick<RaceVehicle, 'car' | 'x' | 'y' | 'angle' | 'vx' | 'vy' | 'yawRate' | 'grounded' | 'structureRunId' | 'z'>

const HALF = 0.5
const BODY_CORNER_RADIUS = 4
const CONE_FOOT_RADIUS = 4
const CONTACT_RADIUS = BODY_CORNER_RADIUS + CONE_FOOT_RADIUS
const CONTACT_RADIUS_SQUARED = CONTACT_RADIUS * CONTACT_RADIUS
const CONTACT_SPEED = { minimum: 4, fullStrength: 240, separatingTolerance: 0.01, swipeStrength: 0.25 }
const CONE_SPEED = { outwardBase: 24, outwardTransfer: 0.7, tangentTransfer: 0.48, maximum: 300 }

function contactBody(car: CarId) {
  const { x, width, height } = vehicleBitmapBounds(car)
  return {
    centerX: (x + width * HALF) * VEHICLE_VISUAL_SCALE,
    halfLength: width * HALF * VEHICLE_VISUAL_SCALE - BODY_CORNER_RADIUS,
    halfWidth: height * HALF * VEHICLE_VISUAL_SCALE - BODY_CORNER_RADIUS,
  }
}

const CONTACT_BODIES = {
  blue: contactBody('blue'),
  red: contactBody('red'),
  green: contactBody('green'),
  yellow: contactBody('yellow'),
} satisfies Record<CarId, ReturnType<typeof contactBody>>

/** Returns a visual kick in world units per second for the cone's foot. */
export function coneContact(car: ConeCar, cone: Vector2): { vx: number; vy: number; strength: number } | undefined {
  if (!car.grounded || car.structureRunId !== null) return undefined

  const { centerX, halfLength, halfWidth } = CONTACT_BODIES[car.car]
  const cos = Math.cos(car.angle), sin = Math.sin(car.angle)
  const dx = cone.x - car.x, dy = cone.y - car.y
  const x = dx * cos + dy * sin - centerX, y = dy * cos - dx * sin
  let coreX = clamp(x, -halfLength, halfLength), coreY = clamp(y, -halfWidth, halfWidth)
  const edgeX = x - coreX, edgeY = y - coreY
  const distanceSquared = edgeX * edgeX + edgeY * edgeY
  if (distanceSquared > CONTACT_RADIUS_SQUARED) return undefined

  let normalX = 0, normalY = 0
  if (distanceSquared > 0) {
    const distance = Math.sqrt(distanceSquared)
    normalX = edgeX / distance
    normalY = edgeY / distance
  } else if (halfLength - Math.abs(x) < halfWidth - Math.abs(y)) {
    // The cone overlaps the inner rectangle. Use its nearest face.
    normalX = x < 0 ? -1 : 1
    coreX = normalX * halfLength
  } else {
    normalY = y < 0 ? -1 : 1
    coreY = normalY * halfWidth
  }

  const contactX = coreX + normalX * BODY_CORNER_RADIUS + centerX
  const contactY = coreY + normalY * BODY_CORNER_RADIUS
  const vx = car.vx * cos + car.vy * sin - car.yawRate * contactY
  const vy = car.vy * cos - car.vx * sin + car.yawRate * contactX
  const outwardSpeed = vx * normalX + vy * normalY
  if (outwardSpeed < -CONTACT_SPEED.separatingTolerance) return undefined

  const tangentSpeed = vy * normalX - vx * normalY
  const impactSpeed = Math.max(0, outwardSpeed) + Math.abs(tangentSpeed) * CONTACT_SPEED.swipeStrength
  if (impactSpeed < CONTACT_SPEED.minimum) return undefined

  const outward = CONE_SPEED.outwardBase + impactSpeed * CONE_SPEED.outwardTransfer
  const tangent = tangentSpeed * CONE_SPEED.tangentTransfer
  const limit = Math.min(1, CONE_SPEED.maximum / Math.sqrt(outward * outward + tangent * tangent))
  const kickX = outward * normalX - tangent * normalY
  const kickY = outward * normalY + tangent * normalX
  return {
    vx: (kickX * cos - kickY * sin) * limit,
    vy: (kickX * sin + kickY * cos) * limit,
    strength: Math.min(1, impactSpeed / CONTACT_SPEED.fullStrength),
  }
}
