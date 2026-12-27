import type { LayeredRigLayer, LayeredRigPoint } from './layeredRigFormat.js'

interface BlinkEye extends LayeredRigPoint {
  readonly halfWidth: number
  readonly halfHeight: number
  /** Texture-space radians, with Y increasing downward. */
  readonly angle: number
}

export interface LayeredRigBlink {
  readonly width: number
  readonly height: number
  readonly eyes: readonly BlinkEye[]
}

type Pair = readonly [number, number]
const IDLE_CYCLE_MS = 6000
const MIN_PAIR_SPACING = 4
const EYE_WIDTH_RATIO = .4
const EYE_HEIGHT_RATIO = .3
const SINGLE_EYE_SPACING_RATIO = .29
const TEXTURE_EDGE_MARGIN = 1
const MIN_EYE_RADIUS = 1
const BARYCENTRIC_EPSILON = 1e-6

/** Evaluate the barycentric coordinates in a triangle's edited geometry. */
function barycentric(point: Pair, a: Pair, b: Pair, c: Pair): readonly [number, number, number] | undefined {
  const abx = b[0] - a[0], aby = b[1] - a[1]
  const acx = c[0] - a[0], acy = c[1] - a[1]
  const px = point[0] - a[0], py = point[1] - a[1]
  const area = abx * acy - aby * acx
  if (Math.abs(area) <= Number.EPSILON) return undefined
  const v = (px * acy - py * acx) / area
  const w = (abx * py - aby * px) / area
  const u = 1 - v - w
  if (Math.min(u, v, w) < -BARYCENTRIC_EPSILON) return undefined
  return [u, v, w]
}

/** Convert a source-space joint to the original texture without changing the
 * authored mesh. Edited vertex positions may move the eye relative to its UV.
 */
function texturePoint(layer: LayeredRigLayer, joint: LayeredRigPoint): LayeredRigPoint | undefined {
  const target: Pair = [(joint.x - layer.x) / layer.width, (joint.y - layer.y) / layer.height]
  const vertices = layer.mesh.vertices
  const geometry = layer.mesh.positions ?? vertices
  for (const [i, j, k] of layer.mesh.triangles) {
    const a = geometry[i], b = geometry[j], c = geometry[k]
    const ta = vertices[i], tb = vertices[j], tc = vertices[k]
    if (!a || !b || !c || !ta || !tb || !tc) continue
    const weights = barycentric(target, a, b, c)
    if (!weights) continue
    const [u, v, w] = weights
    return {
      x: (ta[0] * u + tb[0] * v + tc[0] * w) * layer.width,
      y: (ta[1] * u + tb[1] * v + tc[1] * w) * layer.height,
    }
  }
  return undefined
}

function eyeSide(id: string): 'left' | 'right' | 'single' | undefined {
  switch (id.toLowerCase().replace(/[-_]/g, '')) {
    case 'le':
    case 'lefteye': return 'left'
    case 're':
    case 'righteye': return 'right'
    case 'e':
    case 'eye':
    case 'singleeye': return 'single'
    default: return undefined
  }
}

function findEyes(layer: LayeredRigLayer): LayeredRigPoint[] {
  const bySide = new Map<string, LayeredRigPoint>()
  for (const joint of layer.joints) {
    const side = eyeSide(joint.id)
    if (!side || bySide.has(side)) continue
    const point = texturePoint(layer, joint)
    if (point) bySide.set(side, point)
  }
  const left = bySide.get('left'), right = bySide.get('right')
  if (left && right) return [left, right].sort((a, b) => a.x - b.x)
  const single = left ?? right ?? bySide.get('single')
  return single ? [single] : []
}

/** Limit the full rotated ellipse to the texture bounds, with a one-pixel margin. */
function boundedEye(point: LayeredRigPoint, layer: LayeredRigLayer, spacing: number, angle: number): BlinkEye | undefined {
  const width = spacing * EYE_WIDTH_RATIO, height = spacing * EYE_HEIGHT_RATIO
  const cosine = Math.cos(angle), sine = Math.sin(angle)
  const edgeX = Math.hypot(cosine * width, sine * height)
  const edgeY = Math.hypot(sine * width, cosine * height)
  const marginX = Math.min(point.x, layer.width - point.x) - TEXTURE_EDGE_MARGIN
  const marginY = Math.min(point.y, layer.height - point.y) - TEXTURE_EDGE_MARGIN
  const scale = Math.min(1, marginX / edgeX, marginY / edgeY)
  const halfWidth = width * scale, halfHeight = height * scale
  if (halfWidth < MIN_EYE_RADIUS || halfHeight < MIN_EYE_RADIUS) return undefined
  return { ...point, halfWidth, halfHeight, angle }
}

export function prepareLayeredRigBlink(layer: LayeredRigLayer): LayeredRigBlink | undefined {
  if (!/^(head|face)(?:[-_]|$)/i.test(layer.id)) return undefined
  const [first, second] = findEyes(layer)
  if (!first) return undefined
  const dx = second ? second.x - first.x : 0
  const dy = second ? second.y - first.y : 0
  const distance = Math.hypot(dx, dy)
  const paired = second !== undefined && distance >= MIN_PAIR_SPACING
  const spacing = paired ? distance : Math.min(layer.width, layer.height) * SINGLE_EYE_SPACING_RATIO
  const angle = paired ? Math.atan2(dy, dx) : 0
  const eyes = [first, ...(paired ? [second] : [])]
    .map(point => boundedEye(point, layer, spacing, angle))
    .filter((eye): eye is BlinkEye => eye !== undefined)
  return eyes.length ? { width: layer.width, height: layer.height, eyes } : undefined
}

function pulse(elapsed: number, center: number, halfDuration: number): number {
  const distance = Math.abs(elapsed - center) / halfDuration
  return distance < 1 ? (1 + Math.cos(Math.PI * distance)) / 2 : 0
}

/** Match the original flat-rig blink timing while idle continues during taps. */
export function layeredRigBlinkAmount(elapsed: number, tapAt?: number): number {
  const idle = elapsed % IDLE_CYCLE_MS
  const tap = tapAt === undefined ? -1 : elapsed - tapAt
  return Math.max(pulse(idle, 895, 105), pulse(idle, 4800, 95), pulse(tap, 160, 105), pulse(tap, 1170, 280))
}
