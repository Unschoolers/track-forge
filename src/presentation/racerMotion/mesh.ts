import type { ChestJoint, RacerRig } from './rig.js'

export const width = 420
export const height = 560

function smooth(t: number) {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

function falloff(x: number, y: number, point: readonly [number, number], radius: number) {
  return Math.exp(-(((x - point[0]) ** 2 + (y - point[1]) ** 2) / radius ** 2))
}

// Local compression is parallel to the eyelid normal. Occluded eyes can be omitted.
function eyelid(rig: RacerRig, x: number, y: number) {
  for (const [cx, cy, radius, slope] of rig.eyes) {
    const u = (x - cx) / radius
    const v = (y - cy - slope * (x - cx)) / radius
    if (Math.abs(u) >= 1.2 || Math.abs(v) >= 0.83) continue
    return (0.08 - v) * radius * smooth((1.2 - Math.abs(u)) / 0.52) * smooth((0.83 - Math.abs(v)) / 0.48)
  }
  return 0
}

// Compact, smooth influence. Near the neck or hips the effective radius is
// shortened so movement cannot leak into the face or legs.
const fullMotionRadius = 25

function chestWeight(rig: RacerRig, joint: ChestJoint | undefined, x: number, y: number) {
  if (!joint) return 0
  const [cx, cy, requestedRadius, strength] = joint
  const radius = Math.min(requestedRadius, cy - rig.neck[1], rig.hip[1] - cy)
  if (radius <= 0 || strength === 0) return 0
  const falloff = 1 - ((x - cx) ** 2 + (y - cy) ** 2) / radius ** 2
  return falloff > 0 ? strength * falloff ** 2 * Math.min(1, radius / fullMotionRadius) : 0
}

function skin(rig: RacerRig, x: number, y: number) {
  const spine = smooth((rig.hip[1] - y) / (rig.hip[1] - rig.neck[1]))
  const head = falloff(x, y, rig.head, (rig.neck[1] - rig.head[1]) * 1.6)
  const hair = falloff(x, y, rig.hair, 45)
  const reach = falloff(x, y, rig.reach, 54)
  const prop = falloff(x, y, rig.prop, 67)
  const chestLeft = chestWeight(rig, rig.chest?.[0], x, y)
  const chestRight = chestWeight(rig, rig.chest?.[1], x, y)
  return { x, y, spine, head, hair, reach, prop, lid: eyelid(rig, x, y), chestLeft, chestRight }
}

const step = 7

// Refine only cells around eyes. Split adjacent edges too, so moving lids cannot
// open cracks between the face and the lower-density body mesh.
function dense(rig: RacerRig, x: number, y: number) {
  return rig.eyes.some(([cx, cy, r]) =>
    Math.abs(cx - x - step / 2) < 1.3 * r + step && Math.abs(cy - y - step / 2) < 1.7 * r + step)
}

type Index = (x: number, y: number) => number
function coarse(rig: RacerRig, index: Index, x: number, y: number) {
  const edges: number[] = []
  const side = (dx: number, dy: number, split: boolean) => {
    const count = split ? step : 1
    for (let n = 0; n < count; n++) edges.push(index(x + n * dx, y + n * dy))
    x += step * dx
    y += step * dy
  }
  side(1, 0, dense(rig, x, y - step))
  side(0, 1, dense(rig, x, y))
  side(-1, 0, dense(rig, x - step, y))
  side(0, -1, dense(rig, x - step, y - step))
  const triangles = []
  const center = edges.length === 4 ? index(x, y) : index(x + step / 2, y + step / 2)
  for (const [i, start] of edges.entries()) {
    const end = edges[(i + 1) % edges.length]
    if (end !== undefined && start !== center && end !== center) triangles.push(center, start, end)
  }
  return triangles
}

function refined(index: Index, x: number, y: number) {
  const triangles = []
  for (let u = x; u < x + step; u++) {
    for (let v = y; v < y + step; v++) {
      const a = index(u, v)
      const b = index(u + 1, v)
      const c = index(u, v + 1)
      triangles.push(a, b, c, b, index(u + 1, v + 1), c)
    }
  }
  return triangles
}

export function bindMesh(rig: RacerRig) {
  const vertices: ReturnType<typeof skin>[] = []
  const coords: number[] = []
  const indices: number[] = []
  const ids = new Map<number, number>()
  function index(x: number, y: number) {
    const id = y * (width + 2) * 2 + x
    const existing = ids.get(id)
    if (existing !== undefined) return existing
    const next = vertices.length
    ids.set(id, next)
    vertices.push(skin(rig, x, y))
    coords.push(x / width, y / height)
    return next
  }
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (dense(rig, x, y)) indices.push(...refined(index, x, y))
      else indices.push(...coarse(rig, index, x, y))
    }
  }
  return { vertices, uv: new Float32Array(coords), indices: new Uint32Array(indices) }
}
