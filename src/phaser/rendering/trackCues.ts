import type Phaser from 'phaser'
import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { MAX_RECOVERY_CHECKPOINTS } from '@/domain/track/recoveryCheckpoints'
import { roadGateGeometry, roadGateSpan } from '@/domain/track/trackGeometry'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import type { WorldBounds } from '@/presentation/environments/groundTexture'

export interface RoadTransitionCue {
  readonly center: Vector2
  readonly tangent: Vector2
  readonly span: { readonly min: number; readonly max: number }
  readonly kind: 'surface' | 'ramp-entry' | 'ramp-exit' | 'jump-lip'
  readonly color: number
  readonly markCount: 1 | 2 | 3
  readonly night: boolean
}

const ACTIVE_CHECKPOINT = { width: 7, line: 0x79efff, alpha: 0.94, dot: 0xffdf68, dotAlpha: 1, radius: 5 }
const INACTIVE_CHECKPOINT = { width: 3, line: 0x38a5c4, alpha: 0.46, dot: 0x9bdbe8, dotAlpha: 0.62, radius: 3 }

interface CheckpointGate {
  readonly center: Vector2
  readonly left: Vector2
  readonly right: Vector2
}

function checkpointGate(path: RoadPath, index: number): CheckpointGate | undefined {
  const gate = roadGateGeometry(path, index)
  if (!gate) return undefined
  const { center, tangent } = gate
  const span = roadGateSpan(path, index, ROAD_GEOMETRY.checkpointHalfWidth)
  return {
    center,
    left: { x: center.x - tangent.y * span.min, y: center.y + tangent.x * span.min },
    right: { x: center.x - tangent.y * span.max, y: center.y + tangent.x * span.max },
  }
}

function paintCheckpoint(
  graphics: Phaser.GameObjects.Graphics,
  gate: CheckpointGate,
  active: boolean,
  editorZoom?: number,
): void {
  const { center: point, left, right } = gate
  const style = active ? ACTIVE_CHECKPOINT : INACTIVE_CHECKPOINT
  if (editorZoom) graphics.lineStyle(6 / editorZoom, 0x66d9ff, 1)
  else graphics.lineStyle(style.width, style.line, style.alpha)
  graphics.beginPath()
  graphics.moveTo(left.x, left.y)
  graphics.lineTo(right.x, right.y)
  graphics.strokePath()
  if (!editorZoom) {
    graphics.fillStyle(style.dot, style.dotAlpha)
    graphics.fillCircle(left.x, left.y, style.radius)
    graphics.fillCircle(right.x, right.y, style.radius)
    return
  }
  const scale = 1 / Math.max(0.01, editorZoom)
  graphics.fillStyle(0x112c3d, 1)
  graphics.fillCircle(point.x, point.y, 8 * scale)
  graphics.lineStyle(2 * scale, 0x66d9ff, 1)
  graphics.strokeCircle(point.x, point.y, 8 * scale)
  graphics.fillStyle(0xf4f7fb, 1)
  graphics.fillCircle(point.x, point.y, 3.5 * scale)
}

/** Player recovery markers use the same geometry as the timing gates. */
export function renderRecoveryCheckpoints(
  graphics: Phaser.GameObjects.Graphics,
  path: RoadPath,
  checkpoints: readonly number[],
  editorZoom?: number,
  nextCheckpoint?: number,
): void {
  for (const index of checkpoints) {
    const gate = checkpointGate(path, index)
    if (!gate) continue
    paintCheckpoint(graphics, gate, index === nextCheckpoint, editorZoom)
  }
}

export interface RaceCheckpointBatch {
  readonly graphics: Phaser.GameObjects.Graphics
  readonly bounds: WorldBounds
  readonly index: number
  setActive(active: boolean): void
}

function checkpointBounds({ left, right }: CheckpointGate): WorldBounds {
  const padding = ACTIVE_CHECKPOINT.radius
  return {
    left: Math.min(left.x, right.x) - padding,
    top: Math.min(left.y, right.y) - padding,
    right: Math.max(left.x, right.x) + padding,
    bottom: Math.max(left.y, right.y) + padding,
  }
}

function createCheckpointBatch(
  scene: Phaser.Scene,
  gate: CheckpointGate,
  index: number,
  initiallyActive: boolean,
): RaceCheckpointBatch {
  const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.lamp)
  let active = initiallyActive
  paintCheckpoint(graphics, gate, active)
  return {
    graphics,
    bounds: checkpointBounds(gate),
    index,
    setActive(nextActive) {
      if (active === nextActive) return
      active = nextActive
      graphics.clear()
      paintCheckpoint(graphics, gate, active)
    },
  }
}

/** Independent gates allow the race scene to cull markers without rebuilding them. */
export function createRaceCheckpointBatches(
  scene: Phaser.Scene,
  path: RoadPath,
  checkpoints: readonly number[],
  nextCheckpoint?: number,
): RaceCheckpointBatch[] {
  const batches: RaceCheckpointBatch[] = []
  for (const index of checkpoints) {
    if (batches.length === MAX_RECOVERY_CHECKPOINTS) break
    const gate = checkpointGate(path, index)
    if (gate) batches.push(createCheckpointBatch(scene, gate, index, index === nextCheckpoint))
  }
  return batches
}

const CUE_APPROACH: Record<RoadTransitionCue['kind'], number> = {
  'jump-lip': 12, 'ramp-entry': -14, 'ramp-exit': 14, surface: 0,
}

/** Surface changes and elevated-road thresholds get a compact transverse cue. */
export function buildRoadTransitionCues(
  path: RoadPath,
  night: boolean,
): readonly RoadTransitionCue[] {
  const cues: RoadTransitionCue[] = []
  const count = path.closed ? path.points.length : path.points.length - 1
  for (let index = 0; index < count; index += 1) {
    const before = path.points[index]
    const after = path.points[(index + 1) % path.points.length]
    if (!before || !after) continue
    const jumpLip = path.roadSurface.jumpLips.find(lip => lip.beforeIndex === index)
    const kind = transitionKind(before, after, Boolean(jumpLip))
    if (!kind) continue
    const gate = jumpLip ?? roadGateGeometry(path, index + 1)
    if (!gate) continue
    const span = jumpLip ? { min: -ROAD_GEOMETRY.surfaceWidth / 2 + 3, max: ROAD_GEOMETRY.surfaceWidth / 2 - 3 } : roadGateSpan(path, index + 1, ROAD_GEOMETRY.surfaceWidth / 2 - 3)
    const approach = CUE_APPROACH[kind]
    const center = {
      x: gate.center.x + gate.tangent.x * approach,
      y: gate.center.y + gate.tangent.y * approach,
    }
    cues.push({
      center,
      tangent: gate.tangent,
      span,
      kind,
      ...transitionCueStyle(kind, after.surface, night),
      night,
    })
  }
  return cues
}

function transitionKind(before: RoadPath['points'][number], after: RoadPath['points'][number], jumpLip: boolean): RoadTransitionCue['kind'] | undefined {
  if (jumpLip) return 'jump-lip'
  if (before.structure !== 'overpass' && after.structure === 'overpass') return 'ramp-entry'
  if (before.structure === 'overpass' && after.structure !== 'overpass') return 'ramp-exit'
  if (before.surface !== after.surface) return 'surface'
  return undefined
}

function transitionCueStyle(kind: RoadTransitionCue['kind'], surface: RoadPath['points'][number]['surface'], night: boolean): Pick<RoadTransitionCue, 'markCount' | 'color'> {
  if (kind !== 'surface') return { markCount: 1, color: kind === 'jump-lip' ? 0xffcf55 : night ? 0xffd36b : 0xf0a82d }
  if (surface === 'ice') return { markCount: 3, color: night ? 0x8eeaff : 0x58c9ea }
  if (surface === 'dirt') return { markCount: 2, color: night ? 0xffdc88 : 0xd39a4a }
  return { markCount: 1, color: night ? 0xe4f1ff : 0xffffff }
}

export function paintRoadTransitionCue(
  graphics: Phaser.GameObjects.Graphics,
  cue: RoadTransitionCue,
): void {
  const { center, tangent, span, kind, color, night } = cue
  const normal = { x: -tangent.y, y: tangent.x }
  const pointAt = (across: number, along = 0): Vector2 => ({
    x: center.x + normal.x * across + tangent.x * along,
    y: center.y + normal.y * across + tangent.y * along,
  })
  if (kind === 'surface') {
    // Surface-specific repeated edge slashes show the new grip material while
    // leaving the center of the road clear for lane and crossing markings.
    graphics.lineStyle(2.6, color, night ? 0.96 : 0.9)
    for (const edge of [span.min + 4, span.max - 4]) {
      for (let mark = 0; mark < cue.markCount; mark += 1) {
        const along = (mark - (cue.markCount - 1) / 2) * 5
        const start = pointAt(edge - 2, along - 3)
        const end = pointAt(edge + 2, along + 3)
        graphics.lineBetween(start.x, start.y, end.x, end.y)
      }
    }
    return
  }
  // Ramp marks stay on the low ground approach, beyond opaque deck geometry.
  // Their arrow points toward the raised section from either end.
  const towardRamp = kind === 'ramp-entry' || kind === 'jump-lip' ? 1 : -1
  graphics.lineStyle(3, color, night ? 0.98 : 0.92)
  for (const along of [-5, 5]) {
    const left = pointAt(span.min, along)
    const right = pointAt(span.max, along)
    graphics.lineBetween(left.x, left.y, right.x, right.y)
  }
  for (const edge of [span.min, span.max]) {
    const marker = pointAt(edge)
    graphics.fillStyle(color, 1)
    graphics.fillCircle(marker.x, marker.y, 3.5)
  }
  const tip = pointAt(0, towardRamp * 8)
  for (const side of [-1, 1]) {
    const tail = pointAt(side * 6, -towardRamp * 1)
    graphics.lineBetween(tail.x, tail.y, tip.x, tip.y)
  }
}

export function renderRoadTransitions(
  graphics: Phaser.GameObjects.Graphics,
  path: RoadPath,
  night: boolean,
): void {
  for (const cue of buildRoadTransitionCues(path, night)) paintRoadTransitionCue(graphics, cue)
}
