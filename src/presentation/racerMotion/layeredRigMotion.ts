import type { LayeredRigLayer, LayeredRigManifest } from './layeredRigFormat.js'
import { chestMotion, chestSide, MAX_CHEST_MOTION } from './layeredRigChest.js'
import { layeredRigBlinkAmount, prepareLayeredRigBlink, type LayeredRigBlink } from './layeredRigBlink.js'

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
const CHEST_RADIUS_RATIO = .42
const CHEST_SPACING_RATIO = .95
const CHEST_IDLE_DISPLACEMENT = .16
const CHEST_TAP_DISPLACEMENT = .37
const LEFT_CHEST_DELAY_MS = 130
const RIGHT_CHEST_DELAY_MS = 210
const REACTION_OSCILLATIONS = 3
const COORDS_PER_VERTEX = 2
const GEOMETRY_SAFETY_MARGIN = .5

export interface LayeredRigMeshFrame {
  readonly id: string
  readonly uv: Float32Array
  readonly indices: Uint32Array
  readonly positions: Float32Array
  readonly blink?: LayeredRigBlink
  blinkAmount?: number
}

type Transform = { cosine: number; sine: number; x: number; y: number }
type JointInfluence = { index: number; weight: number }
type Vertex = { x: number; y: number; influences: readonly JointInfluence[] }
type PreparedJoint = {
  x: number
  y: number
  radius: number
  idle: number
  tap: number
  delay: number
  limit: number
  chest: boolean
}
type PreparedLayer = {
  layer: LayeredRigLayer
  parent: PreparedLayer | undefined
  delay: number
  joints: readonly PreparedJoint[]
  offsetLimit: number
  vertices: readonly Vertex[]
  frame: LayeredRigMeshFrame
  transform: Transform
  offsets: Float32Array
}

function rigidFace(id: string): boolean {
  return /^(head|face|eyes?|mouth|nose|brows?|eyelids?)(?:[-_]|$)/i.test(id)
}

function influenceAt(joints: readonly PreparedJoint[], x: number, y: number): JointInfluence[] {
  const influences: JointInfluence[] = []
  let total = 0
  for (const [index, joint] of joints.entries()) {
    const proximity = 1 - Math.hypot(x - joint.x, y - joint.y) / joint.radius
    if (proximity <= 0) continue
    const weight = proximity * proximity * (joint.chest ? 3 - 2 * proximity : 1)
    influences.push({ index, weight })
    total += weight
  }
  if (total > 1) for (const influence of influences) influence.weight /= total
  return influences
}

function addAreaWeights(weights: Float64Array, vertex: Vertex, coefficient: number) {
  for (const { index, weight } of vertex.influences) weights[index] = (weights[index] ?? 0) + coefficient * weight
}

/** A vertical joint offset changes triangle area linearly. Bound the combined
 * change from all joint offsets to half the rest area to preserve winding.
 */
function geometryLimit(layer: LayeredRigLayer, vertices: readonly Vertex[], jointCount: number) {
  let limit = Number.POSITIVE_INFINITY
  const weights = new Float64Array(jointCount)
  for (const [i, j, k] of layer.mesh.triangles) {
    const a = vertices[i], b = vertices[j], c = vertices[k]
    if (!a || !b || !c) throw new Error('Layered rig triangle is missing a vertex.')
    const ab = b.x - a.x, ac = c.x - a.x
    const area = Math.abs(ab * (c.y - a.y) - ac * (b.y - a.y))
    weights.fill(0)
    addAreaWeights(weights, a, ac - ab)
    addAreaWeights(weights, b, -ac)
    addAreaWeights(weights, c, ab)
    const displacement = weights.reduce((total, weight) => total + Math.abs(weight), 0)
    if (displacement > 0) limit = Math.min(limit, GEOMETRY_SAFETY_MARGIN * area / displacement)
  }
  return limit
}

function chestRadius(layer: LayeredRigLayer, joint: LayeredRigLayer['joints'][number], side: 'left' | 'right') {
  const opposite = layer.joints.find(item => chestSide(item.id) === (side === 'left' ? 'right' : 'left'))
  const radius = Math.min(layer.width, layer.height) * CHEST_RADIUS_RATIO
  if (!opposite) return radius
  const spacing = Math.hypot(opposite.x - joint.x, opposite.y - joint.y)
  return spacing > 0 ? Math.min(radius, spacing * CHEST_SPACING_RATIO) : radius
}

function prepareJoints(layer: LayeredRigLayer, delay: number): readonly PreparedJoint[] {
  if (rigidFace(layer.id)) return []
  const radius = Math.min(layer.width, layer.height) * LOCAL_RADIUS_RATIO
  const gain = RADIANS_PER_DEGREE * radius * LOCAL_DISPLACEMENT_GAIN
  return layer.joints.map((joint, index) => {
    const chest = chestMotion(joint), side = chestSide(joint.id)
    if (!chest || !side) return {
      x: joint.x, y: joint.y, radius, chest: false, limit: radius * MAX_LOCAL_DISPLACEMENT_RATIO,
      delay: Math.min(MAX_DELAY_MS, delay + JOINT_DELAY_MS * (index + 1)),
      idle: layer.animation.idleDegrees * gain, tap: layer.animation.tapDegrees * gain,
    }
    const localRadius = chestRadius(layer, joint, side)
    return {
      x: joint.x, y: joint.y, radius: localRadius, chest: true, limit: Number.POSITIVE_INFINITY,
      delay: Math.min(MAX_DELAY_MS, delay + (side === 'left' ? LEFT_CHEST_DELAY_MS : RIGHT_CHEST_DELAY_MS)),
      idle: localRadius * CHEST_IDLE_DISPLACEMENT * chest.idle / MAX_CHEST_MOTION,
      tap: localRadius * CHEST_TAP_DISPLACEMENT * chest.tap / MAX_CHEST_MOTION,
    }
  })
}

function prepare(layer: LayeredRigLayer, parent: PreparedLayer | undefined): PreparedLayer {
  const delay = parent ? Math.min(MAX_DELAY_MS, parent.delay + FOLLOW_DELAY_MS) : 0
  const joints = prepareJoints(layer, delay)
  const blink = prepareLayeredRigBlink(layer)
  const vertices = (layer.mesh.positions ?? layer.mesh.vertices).map(([u, v]) => {
    const x = layer.x + u * layer.width
    const y = layer.y + v * layer.height
    return { x, y, influences: influenceAt(joints, x, y) }
  })
  return {
    layer, parent, joints, vertices, delay,
    offsetLimit: joints.length ? geometryLimit(layer, vertices, joints.length) : 0,
    frame: {
      id: layer.id,
      uv: new Float32Array(layer.mesh.vertices.flatMap(pair => [...pair])),
      indices: new Uint32Array(layer.mesh.triangles.flatMap(triangle => [...triangle])),
      positions: new Float32Array(vertices.length * COORDS_PER_VERTEX),
      ...(blink ? { blink, blinkAmount: 0 } : {}),
    },
    transform: { cosine: 1, sine: 0, x: 0, y: 0 },
    offsets: new Float32Array(joints.length),
  }
}

function tapWave(elapsed: number, delay: number): number {
  const progress = (elapsed - delay) / (LAYERED_RIG_REACTION_MS - delay)
  if (progress <= 0 || progress >= 1) return 0
  const remaining = 1 - progress
  return Math.sin(progress * FULL_CIRCLE * REACTION_OSCILLATIONS) * remaining * remaining
}

function idleWave(elapsed: number, delay: number): number {
  return Math.sin(Math.max(0, elapsed - delay) / IDLE_PERIOD_MS * FULL_CIRCLE)
}

function angleAt(animation: LayeredRigLayer['animation'], elapsed: number, delay: number, tapAt?: number): number {
  const idle = idleWave(elapsed, delay)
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
  for (const [index, joint] of current.joints.entries()) {
    const { delay, idle, tap } = joint
    const limit = Math.min(joint.limit, current.offsetLimit)
    const reaction = tapAt === undefined ? 0 : tapWave(elapsed - tapAt, delay)
    const offset = idle * idleWave(elapsed, delay) + tap * reaction
    current.offsets[index] = Math.max(-limit, Math.min(limit, offset))
  }
}

function offsetAt(vertex: Vertex, offsets: Float32Array): number {
  let offset = 0
  for (const influence of vertex.influences) {
    offset += influence.weight * (offsets[influence.index] ?? 0)
  }
  return offset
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
 * Position buffers follow body motion; eye markers supply a localized texture warp.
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
      for (const current of prepared) {
        if (current.frame.blink) current.frame.blinkAmount = 0
        writeFrame(current, manifest.source, true)
      }
      return frames
    },
    sample(elapsed: number, tapAt?: number): readonly LayeredRigMeshFrame[] {
      const blink = layeredRigBlinkAmount(elapsed, tapAt)
      for (const current of prepared) {
        if (current.frame.blink) current.frame.blinkAmount = blink
        transformLayer(current, angleAt(current.layer.animation, elapsed, current.delay, tapAt))
        updateJointOffsets(current, elapsed, tapAt)
        writeFrame(current, manifest.source, false)
      }
      return frames
    },
  }
}
