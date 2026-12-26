import type { LayeredRigLayer, LayeredRigManifest } from './layeredRigFormat.js'

export const LAYERED_RIG_REACTION_MS = 2400
const IDLE_PERIOD_MS = 5200
const FOLLOW_DELAY_MS = 85
const JOINT_DELAY_MS = 35
const MAX_DELAY_MS = 420
const HALF_TURN_DEGREES = 180
const FULL_TURN_DEGREES = 360
const RADIANS_PER_DEGREE = Math.PI / HALF_TURN_DEGREES
const FULL_CIRCLE = RADIANS_PER_DEGREE * FULL_TURN_DEGREES
const LOCAL_RADIUS_RATIO = .32
const LOCAL_DISPLACEMENT_GAIN = .24
const MAX_LOCAL_DISPLACEMENT_RATIO = .06
const REACTION_OSCILLATIONS = 3
const COORDS_PER_VERTEX = 2
const GEOMETRY_SAFETY_MARGIN = .5

export interface LayeredRigMeshFrame {
  readonly id: string
  readonly uv: Float32Array
  readonly indices: Uint32Array
  readonly positions: Float32Array
}

type Transform = { cosine: number; sine: number; x: number; y: number }
type JointInfluence = { index: number; weight: number }
type Vertex = { x: number; y: number; influences: readonly JointInfluence[] }
type PreparedLayer = {
  layer: LayeredRigLayer
  parent: PreparedLayer | undefined
  delay: number
  radius: number
  offsetLimit: number
  vertices: readonly Vertex[]
  frame: LayeredRigMeshFrame
  transform: Transform
  offsets: Float32Array
}

function rigidFace(id: string): boolean {
  return /^(head|face|eyes?|mouth|nose|brows?|eyelids?)(?:[-_]|$)/i.test(id)
}

function influenceAt(layer: LayeredRigLayer, x: number, y: number, radius: number): JointInfluence[] {
  if (rigidFace(layer.id)) return []
  const influences: JointInfluence[] = []
  for (const [index, joint] of layer.joints.entries()) {
    const proximity = 1 - Math.hypot(x - joint.x, y - joint.y) / radius
    if (proximity > 0) influences.push({ index, weight: proximity * proximity })
  }
  return influences
}

/** For each triangle, limit the worst vertical displacement to half its signed
 * area so even a very thin triangle created during editing cannot invert.
 */
function geometryLimit(layer: LayeredRigLayer, vertices: readonly Vertex[], radius: number) {
  let limit = radius * MAX_LOCAL_DISPLACEMENT_RATIO
  for (const [i, j, k] of layer.mesh.triangles) {
    const a = vertices[i], b = vertices[j], c = vertices[k]
    if (!a || !b || !c) throw new Error('Layered rig triangle is missing a vertex.')
    const ab = b.x - a.x, ac = c.x - a.x
    const area = Math.abs(ab * (c.y - a.y) - ac * (b.y - a.y))
    const displacement = Math.abs(ab) + Math.abs(ac) + Math.abs(ac - ab)
    if (displacement > 0) limit = Math.min(limit, GEOMETRY_SAFETY_MARGIN * area / displacement)
  }
  return limit
}

function prepare(layer: LayeredRigLayer, parent: PreparedLayer | undefined): PreparedLayer {
  const radius = Math.min(layer.width, layer.height) * LOCAL_RADIUS_RATIO
  const vertices = (layer.mesh.positions ?? layer.mesh.vertices).map(([u, v]) => {
    const x = layer.x + u * layer.width
    const y = layer.y + v * layer.height
    return { x, y, influences: influenceAt(layer, x, y, radius) }
  })
  return {
    layer, parent, radius, vertices, offsetLimit: geometryLimit(layer, vertices, radius),
    delay: parent ? Math.min(MAX_DELAY_MS, parent.delay + FOLLOW_DELAY_MS) : 0,
    frame: {
      id: layer.id,
      uv: new Float32Array(layer.mesh.vertices.flatMap(pair => [...pair])),
      indices: new Uint32Array(layer.mesh.triangles.flatMap(triangle => [...triangle])),
      positions: new Float32Array(vertices.length * COORDS_PER_VERTEX),
    },
    transform: { cosine: 1, sine: 0, x: 0, y: 0 },
    offsets: new Float32Array(layer.joints.length),
  }
}

function tapWave(elapsed: number, delay: number): number {
  const progress = (elapsed - delay) / (LAYERED_RIG_REACTION_MS - delay)
  if (progress <= 0 || progress >= 1) return 0
  const remaining = 1 - progress
  return Math.sin(progress * FULL_CIRCLE * REACTION_OSCILLATIONS) * remaining * remaining
}

function angleAt(animation: LayeredRigLayer['animation'], elapsed: number, delay: number, tapAt?: number): number {
  const idle = Math.sin(Math.max(0, elapsed - delay) / IDLE_PERIOD_MS * FULL_CIRCLE)
  const tap = tapAt === undefined ? 0 : tapWave(elapsed - tapAt, delay)
  return RADIANS_PER_DEGREE * (animation.idleDegrees * idle + animation.tapDegrees * tap)
}

function transformLayer(current: PreparedLayer, radians: number) {
  const { x, y } = current.layer.pivot
  const cosine = Math.cos(radians), sine = Math.sin(radians)
  const tx = x - cosine * x + sine * y
  const ty = y - sine * x - cosine * y
  const parent = current.parent?.transform
  if (!parent) {
    Object.assign(current.transform, { cosine, sine, x: tx, y: ty })
    return
  }
  Object.assign(current.transform, {
    cosine: parent.cosine * cosine - parent.sine * sine,
    sine: parent.sine * cosine + parent.cosine * sine,
    x: parent.cosine * tx - parent.sine * ty + parent.x,
    y: parent.sine * tx + parent.cosine * ty + parent.y,
  })
}

function updateJointOffsets(current: PreparedLayer, elapsed: number, tapAt?: number) {
  const { radius, layer } = current
  const limit = current.offsetLimit
  for (let index = 0; index < current.offsets.length; index++) {
    const delay = Math.min(MAX_DELAY_MS, current.delay + JOINT_DELAY_MS * (index + 1))
    const offset = angleAt(layer.animation, elapsed, delay, tapAt) * radius * LOCAL_DISPLACEMENT_GAIN
    current.offsets[index] = Math.max(-limit, Math.min(limit, offset))
  }
}

function offsetAt(vertex: Vertex, offsets: Float32Array): number {
  let offset = 0, weight = 0
  for (const influence of vertex.influences) {
    offset += influence.weight * (offsets[influence.index] ?? 0)
    weight += influence.weight
  }
  return offset / Math.max(1, weight)
}

function writeFrame(current: PreparedLayer, source: LayeredRigManifest['source'], rest: boolean) {
  const { cosine, sine, x, y } = current.transform
  const positions = current.frame.positions
  for (const [index, vertex] of current.vertices.entries()) {
    const localY = vertex.y + (rest ? 0 : offsetAt(vertex, current.offsets))
    const worldX = rest ? vertex.x : cosine * vertex.x - sine * localY + x
    const worldY = rest ? vertex.y : sine * vertex.x + cosine * localY + y
    positions[index * COORDS_PER_VERTEX] = worldX / source.width
    positions[index * COORDS_PER_VERTEX + 1] = worldY / source.height
  }
}

/** Deterministic source-space hierarchy and localized flexible mesh regions.
 * Only position buffers are rewritten; texture UVs stay attached to the artwork.
 * The manifest owns draw order, which is also parent-before-child order.
 */
export function createLayeredRigMotion(manifest: LayeredRigManifest) {
  const byId = new Map<string, PreparedLayer>()
  const prepared = manifest.layers.map(layer => {
    const parent = layer.parent === null ? undefined : byId.get(layer.parent)
    if (layer.parent !== null && !parent) throw new Error('Layered rig parent must precede child.')
    const result = prepare(layer, parent)
    byId.set(layer.id, result)
    return result
  })
  const frames = prepared.map(current => current.frame)
  return {
    meshes: frames,
    rest(): readonly LayeredRigMeshFrame[] {
      for (const current of prepared) writeFrame(current, manifest.source, true)
      return frames
    },
    sample(elapsed: number, tapAt?: number): readonly LayeredRigMeshFrame[] {
      for (const current of prepared) {
        transformLayer(current, angleAt(current.layer.animation, elapsed, current.delay, tapAt))
        updateJointOffsets(current, elapsed, tapAt)
        writeFrame(current, manifest.source, false)
      }
      return frames
    },
  }
}
