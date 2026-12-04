import type { Vector2 } from '@/domain/model'
import { NIGHT_HEADLIGHT } from '@/presentation/nightLighting'

export const RACE_BEAM_SCALE = .88
const RAY_COUNT = 32
const MAX_BLOCKERS = 3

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
  const range = NIGHT_HEADLIGHT.width * RACE_BEAM_SCALE
  return blockers.flatMap(blocker => {
    const dx = blocker.x - origin.x, dy = blocker.y - origin.y
    const x = dx * cosine + dy * sine, y = -dx * sine + dy * cosine
    const radius = Math.hypot(blocker.halfLength, blocker.halfWidth)
    if (x + radius <= 0 || x - radius >= range || Math.abs(y) > NIGHT_HEADLIGHT.height * RACE_BEAM_SCALE / 2 + radius) return []
    const relativeAngle = blocker.angle - angle
    return [{ ...blocker, x, y, cosine: Math.cos(relativeAngle), sine: Math.sin(relativeAngle) }]
  }).sort((a, b) => a.x - b.x).slice(0, MAX_BLOCKERS)
}

/** Exit fraction of a segment through an oriented body rectangle. The beam
 * illuminates the body up to its far edge, then stops rather than subtracting
 * light from the entire scene. */
function blockerExit(start: Vector2, end: Vector2, blocker: LocalBlocker): number | undefined {
  const x = start.x - blocker.x, y = start.y - blocker.y
  const dx = end.x - start.x, dy = end.y - start.y
  let near = 0, far = 1
  for (const [position, direction, extent] of [
    [x * blocker.cosine + y * blocker.sine, dx * blocker.cosine + dy * blocker.sine, blocker.halfLength],
    [-x * blocker.sine + y * blocker.cosine, -dx * blocker.sine + dy * blocker.cosine, blocker.halfWidth],
  ] as const) {
    if (Math.abs(direction) < 1e-8) {
      if (Math.abs(position) > extent) return undefined
      continue
    }
    const first = (-extent - position) / direction, second = (extent - position) / direction
    near = Math.max(near, Math.min(first, second))
    far = Math.min(far, Math.max(first, second))
    if (near > far) return undefined
  }
  return far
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
  const width = NIGHT_HEADLIGHT.width * RACE_BEAM_SCALE
  const halfHeight = NIGHT_HEADLIGHT.height * RACE_BEAM_SCALE / 2
  const nearWidth = (NIGHT_HEADLIGHT.nearHalfWidth + 7) * RACE_BEAM_SCALE
  let clipped = false
  for (let i = 0; i < RAY_COUNT; i++) {
    const left = i / RAY_COUNT * 2 - 1, right = (i + 1) / RAY_COUNT * 2 - 1
    const middle = (left + right) / 2
    const start = { x: 0, y: nearWidth * middle }
    const end = { x: width, y: halfHeight * middle }
    let fraction = 1
    for (const blocker of candidates) fraction = Math.min(fraction, blockerExit(start, end, blocker) ?? 1)
    clipped ||= fraction < 1
    const vertex = mesh.vertices.length / 4
    for (const [x, y] of [
      [0, nearWidth * left], [0, nearWidth * right],
      [width * fraction, left * (nearWidth + (halfHeight - nearWidth) * fraction)],
      [width * fraction, right * (nearWidth + (halfHeight - nearWidth) * fraction)],
    ] as const) mesh.vertices.push(x, y, x / width, (y + halfHeight) / (halfHeight * 2))
    mesh.indices.push(vertex, vertex + 1, vertex + 2, 0, vertex + 2, vertex + 1, vertex + 3, 0)
  }
  return clipped
}
