import type { Vector2 } from '@/domain/model'
import { NIGHT_HEADLIGHT } from '@/presentation/nightLighting'

export const RACE_BEAM_SCALE = .88
const RAY_COUNT = 32
const MAX_BLOCKERS = 3
const BEAM_WIDTH = NIGHT_HEADLIGHT.width * RACE_BEAM_SCALE
const HALF_HEIGHT = NIGHT_HEADLIGHT.height * RACE_BEAM_SCALE / 2
const NEAR_WIDTH = (NIGHT_HEADLIGHT.nearHalfWidth + 7) * RACE_BEAM_SCALE

export interface HeadlightBlocker extends Vector2 {
  readonly angle: number
  readonly halfLength: number
  readonly halfWidth: number
}

interface LocalBlocker extends HeadlightBlocker {
  readonly cosine: number
  readonly sine: number
}

export interface HeadlightMesh {
  readonly vertices: number[]
  readonly indices: number[]
}

function localBlockers(origin: Vector2, angle: number, blockers: readonly HeadlightBlocker[]): LocalBlocker[] {
  const cosine = Math.cos(angle), sine = Math.sin(angle)
  const candidates: LocalBlocker[] = []
  for (const blocker of blockers) {
    const dx = blocker.x - origin.x, dy = blocker.y - origin.y
    const x = dx * cosine + dy * sine, y = -dx * sine + dy * cosine
    const radius = Math.hypot(blocker.halfLength, blocker.halfWidth)
    if (x + radius <= 0 || x - radius >= BEAM_WIDTH || Math.abs(y) > HALF_HEIGHT + radius) continue
    const relativeAngle = blocker.angle - angle
    candidates.push({ x, y, angle: blocker.angle, halfLength: blocker.halfLength, halfWidth: blocker.halfWidth,
      cosine: Math.cos(relativeAngle), sine: Math.sin(relativeAngle) })
  }
  candidates.sort((a, b) => a.x - b.x)
  if (candidates.length > MAX_BLOCKERS) candidates.length = MAX_BLOCKERS
  return candidates
}

/** Exit fraction of a segment through an oriented body rectangle. The beam
 * illuminates the body up to its far edge, then stops rather than subtracting
 * light from the entire scene. */
function blockerExit(startY: number, endY: number, blocker: LocalBlocker): number | undefined {
  const x = -blocker.x, y = startY - blocker.y
  const dy = endY - startY
  let near = 0, far = 1
  const positionX = x * blocker.cosine + y * blocker.sine
  const directionX = BEAM_WIDTH * blocker.cosine + dy * blocker.sine
  if (Math.abs(directionX) < 1e-8) {
    if (Math.abs(positionX) > blocker.halfLength) return undefined
  } else {
    const firstX = (-blocker.halfLength - positionX) / directionX
    const secondX = (blocker.halfLength - positionX) / directionX
    near = Math.max(near, Math.min(firstX, secondX))
    far = Math.min(far, Math.max(firstX, secondX))
    if (near > far) return undefined
  }
  const positionY = -x * blocker.sine + y * blocker.cosine
  const directionY = -BEAM_WIDTH * blocker.sine + dy * blocker.cosine
  if (Math.abs(directionY) < 1e-8) {
    if (Math.abs(positionY) > blocker.halfWidth) return undefined
  } else {
    const firstY = (-blocker.halfWidth - positionY) / directionY
    const secondY = (blocker.halfWidth - positionY) / directionY
    near = Math.max(near, Math.min(firstY, secondY))
    far = Math.min(far, Math.max(firstY, secondY))
    if (near > far) return undefined
  }
  return far
}

function appendStrip(mesh: HeadlightMesh, strip: number, fraction: number): void {
  const left = strip / RAY_COUNT * 2 - 1, right = (strip + 1) / RAY_COUNT * 2 - 1
  const edge = NEAR_WIDTH + (HALF_HEIGHT - NEAR_WIDTH) * fraction
  const vertex = mesh.vertices.length / 4
  const leftNear = NEAR_WIDTH * left, rightNear = NEAR_WIDTH * right
  const far = BEAM_WIDTH * fraction
  const leftEnd = left * edge, rightEnd = right * edge
  mesh.vertices.push(
    0, leftNear, 0, (leftNear + HALF_HEIGHT) / (HALF_HEIGHT * 2),
    0, rightNear, 0, (rightNear + HALF_HEIGHT) / (HALF_HEIGHT * 2),
    far, leftEnd, far / BEAM_WIDTH, (leftEnd + HALF_HEIGHT) / (HALF_HEIGHT * 2),
    far, rightEnd, far / BEAM_WIDTH, (rightEnd + HALF_HEIGHT) / (HALF_HEIGHT * 2),
  )
  mesh.indices.push(vertex, vertex + 1, vertex + 2, 0, vertex + 2, vertex + 1, vertex + 3, 0)
}

/** One bounded strip mesh in local beam space. UVs remain aligned to the
 * original feathered beam texture; each strip ends at the nearest blocker.
 * Returns false for an unobstructed beam so the ordinary image is reused. */
export function buildHeadlightMesh(mesh: HeadlightMesh, origin: Vector2, angle: number,
  blockers: readonly HeadlightBlocker[]): boolean {
  mesh.vertices.length = 0
  mesh.indices.length = 0
  const candidates = localBlockers(origin, angle, blockers)
  if (!candidates.length) return false
  let clipped = false
  for (let i = 0; i < RAY_COUNT; i++) {
    const middle = (2 * i + 1) / RAY_COUNT - 1
    const startY = NEAR_WIDTH * middle
    const endY = HALF_HEIGHT * middle
    let fraction = 1
    for (const blocker of candidates) fraction = Math.min(fraction, blockerExit(startY, endY, blocker) ?? 1)
    // A clear beam uses the image. Emit leading full strips only on the first hit.
    if (!clipped) {
      if (fraction === 1) continue
      for (let prior = 0; prior < i; prior++) appendStrip(mesh, prior, 1)
      clipped = true
    }
    appendStrip(mesh, i, fraction)
  }
  return clipped
}
