import type Phaser from 'phaser'
import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { DriftCourse } from '@/domain/race/driftCourse'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { MAX_RECOVERY_CHECKPOINTS } from '@/domain/track/recoveryCheckpoints'
import { roadGateGeometry, roadGateSpan } from '@/domain/track/trackGeometry'
import { bridgeSectionLayer } from '@/phaser/rendering/bridgeRenderer'
import { BRIDGE_APPROACH_BITMAP_DEPTH, BRIDGE_DECK_BITMAP_DEPTH, ROAD_MARKINGS_DEPTH } from '@/phaser/rendering/meadowBitmapRenderer'
import type { WorldBounds } from '@/presentation/environments/groundTexture'

export interface RoadTransitionCue {
  readonly center: Vector2
  readonly tangent: Vector2
  readonly span: { readonly min: number; readonly max: number }
  readonly kind: 'surface' | 'ramp-entry' | 'ramp-exit'
  readonly color: number
  readonly markCount: 1 | 2 | 3
  readonly night: boolean
}

const ACTIVE_CHECKPOINT = {
  stripWidth: 7, strip: 0x4ac4d8, stripAlpha: .19,
  lineWidth: 2.2, line: 0x91f2ff, lineAlpha: .94,
  studRadius: 1.95, rimRadius: 3.15, stud: 0xffd475, studAlpha: .95, rimAlpha: .88,
}
const INACTIVE_CHECKPOINT = {
  stripWidth: 5, strip: 0x357c91, stripAlpha: .13,
  lineWidth: 1.35, line: 0x58c7de, lineAlpha: .47,
  studRadius: 1.55, rimRadius: 2.6, stud: 0xffcc77, studAlpha: .58, rimAlpha: .66,
}
const STUD_RIM_COLOR = 0x172228
const CHECKPOINT_CULL_PADDING = 5
const CHECKPOINT_PAINT_DEPTH_OFFSET = .1
const EDITOR_GATE = { color: 0x66d9ff, width: 6, radius: 8, border: 2, dot: 3.5 }

interface CheckpointGate {
  readonly lower: number
  readonly center: Vector2
  readonly left: Vector2
  readonly right: Vector2
}

function checkpointGate(path: RoadPath, index: number): CheckpointGate | undefined {
  const gate = roadGateGeometry(path, index)
  if (!gate) return undefined
  const { lower, center, tangent } = gate
  const span = roadGateSpan(path, index, ROAD_GEOMETRY.checkpointHalfWidth)
  return {
    lower, center,
    left: { x: center.x - tangent.y * span.min, y: center.y + tangent.x * span.min },
    right: { x: center.x - tangent.y * span.max, y: center.y + tangent.x * span.max },
  }
}

type CheckpointSpan = Pick<CheckpointGate, 'left' | 'right'>

function paintRaceCheckpoint(graphics: Phaser.GameObjects.Graphics, { left, right }: CheckpointSpan, active: boolean): void {
  const style = active ? ACTIVE_CHECKPOINT : INACTIVE_CHECKPOINT
  graphics.lineStyle(style.stripWidth, style.strip, style.stripAlpha)
  graphics.lineBetween(left.x, left.y, right.x, right.y)
  graphics.lineStyle(style.lineWidth, style.line, style.lineAlpha)
  graphics.lineBetween(left.x, left.y, right.x, right.y)
  for (const edge of [left, right]) {
    graphics.fillStyle(STUD_RIM_COLOR, style.rimAlpha)
    graphics.fillCircle(edge.x, edge.y, style.rimRadius)
    graphics.fillStyle(style.stud, style.studAlpha)
    graphics.fillCircle(edge.x, edge.y, style.studRadius)
  }
}

function paintEditorCheckpoint(graphics: Phaser.GameObjects.Graphics, { center, left, right }: CheckpointGate, editorZoom: number): void {
  graphics.lineStyle(EDITOR_GATE.width / editorZoom, EDITOR_GATE.color, 1)
  graphics.lineBetween(left.x, left.y, right.x, right.y)
  const scale = 1 / Math.max(0.01, editorZoom)
  graphics.fillStyle(0x112c3d, 1)
  graphics.fillCircle(center.x, center.y, EDITOR_GATE.radius * scale)
  graphics.lineStyle(EDITOR_GATE.border * scale, EDITOR_GATE.color, 1)
  graphics.strokeCircle(center.x, center.y, EDITOR_GATE.radius * scale)
  graphics.fillStyle(0xf4f7fb, 1)
  graphics.fillCircle(center.x, center.y, EDITOR_GATE.dot * scale)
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
    if (editorZoom) paintEditorCheckpoint(graphics, gate, editorZoom)
    else paintRaceCheckpoint(graphics, gate, index === nextCheckpoint)
  }
}

export interface RaceCheckpointBatch {
  readonly graphics: Phaser.GameObjects.Graphics
  readonly bounds: WorldBounds
  readonly index: number
  setActive(active: boolean): void
}

/** Avoid touching any graphics while the next checkpoint remains unchanged. */
export function updateCheckpointBatches(batches: readonly RaceCheckpointBatch[], previous: number | undefined,
  next: number | undefined): number | undefined {
  if (next !== previous) {
    for (const gate of batches) gate.setActive(gate.index === next)
  }
  return next
}

function checkpointBounds({ left, right }: CheckpointSpan): WorldBounds {
  const padding = CHECKPOINT_CULL_PADDING
  return {
    left: Math.min(left.x, right.x) - padding,
    top: Math.min(left.y, right.y) - padding,
    right: Math.max(left.x, right.x) + padding,
    bottom: Math.max(left.y, right.y) + padding,
  }
}

function checkpointSurfaceDepth(path: RoadPath, index: number, { lower, center }: CheckpointGate): number {
  const section = path.closed && index === path.points.length ? 0 : lower
  const layer = bridgeSectionLayer(path, section)
  // At a jump lip, retain the depth of the road that owns wheel contact.
  if (layer && path.points[section]?.structure === 'jump' &&
    path.roadSurface.at(section, center).structureHeight <= 0) return ROAD_MARKINGS_DEPTH
  if (layer === 'deck') return BRIDGE_DECK_BITMAP_DEPTH
  if (layer === 'approach') return BRIDGE_APPROACH_BITMAP_DEPTH
  return checkpointGroundDepth(path, index)
}

function checkpointGroundDepth(path: RoadPath, index: number): number {
  if (!Number.isInteger(index) || (!path.closed && index === 0)) return ROAD_MARKINGS_DEPTH

  // The last stripe on a ramp shares an edge with the adjoining ground road.
  const previous = (index - 1 + path.points.length) % path.points.length
  return path.points[previous]?.structure === 'overpass' && bridgeSectionLayer(path, previous) === 'approach'
    ? BRIDGE_APPROACH_BITMAP_DEPTH
    : ROAD_MARKINGS_DEPTH
}

function createCheckpointBatch(
  scene: Phaser.Scene,
  gate: CheckpointSpan,
  index: number,
  roadDepth: number,
  initiallyActive: boolean,
): RaceCheckpointBatch {
  const graphics = scene.add.graphics().setDepth(roadDepth + CHECKPOINT_PAINT_DEPTH_OFFSET)
  let active = initiallyActive
  paintRaceCheckpoint(graphics, gate, active)
  return {
    graphics,
    bounds: checkpointBounds(gate),
    index,
    setActive(nextActive) {
      if (active === nextActive) return
      active = nextActive
      graphics.clear()
      paintRaceCheckpoint(graphics, gate, active)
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
    if (gate) batches.push(createCheckpointBatch(scene, gate, index, checkpointSurfaceDepth(path, index, gate), index === nextCheckpoint))
  }
  return batches
}

/** Drift uses its exact accepted-gate geometry on flat ground, not authored Race timing samples. */
export function createDriftCheckpointBatches(scene: Phaser.Scene, course: DriftCourse, nextCheckpoint?: number): RaceCheckpointBatch[] {
  const batches: RaceCheckpointBatch[] = []
  for (const [index, gate] of course.gates.entries()) {
    if (gate.kind === 'checkpoint') batches.push(createCheckpointBatch(scene, gate, index, ROAD_MARKINGS_DEPTH, index === nextCheckpoint))
  }
  return batches
}

/** Resolve the next displayed stripe from accepted gate progress, not the car's visual position. */
export function nextCheckpointIndex(race: Pick<RaceState, 'phase' | 'timingGates'>, player: Pick<RaceVehicle, 'nextSector' | 'finishedAt'> | undefined,
  driftCourse?: DriftCourse): number | undefined {
  if (!player) return undefined
  if (!driftCourse) return race.timingGates?.[player.nextSector - 1]
  if (race.phase === 'finished' || player.finishedAt !== null) return undefined
  // Drift nextSector is cumulative across laps; the start gate is already accepted.
  const perLap = driftCourse.gates.length - 1
  if (perLap <= 0) return undefined
  const index = (player.nextSector - 1) % perLap + 1
  return driftCourse.gates[index]?.kind === 'checkpoint' ? index : undefined
}

const TRANSITION_MARGIN = 3
const HALF_WIDTH = 0.5
const RAMP_COLOR = { night: 0xffd36b, day: 0xf0a82d }

const CUE_APPROACH: Record<RoadTransitionCue['kind'], number> = {
  'ramp-entry': -14, 'ramp-exit': 14, surface: 0,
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
    const kind = transitionKind(before, after)
    if (!kind) continue
    const gate = roadGateGeometry(path, index + 1)
    if (!gate) continue
    const span = roadGateSpan(path, index + 1, ROAD_GEOMETRY.surfaceWidth * HALF_WIDTH - TRANSITION_MARGIN)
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

function transitionKind(before: RoadPath['points'][number], after: RoadPath['points'][number]): RoadTransitionCue['kind'] | undefined {
  if (before.structure !== 'overpass' && after.structure === 'overpass') return 'ramp-entry'
  if (before.structure === 'overpass' && after.structure !== 'overpass') return 'ramp-exit'
  if (before.surface !== after.surface) return 'surface'
  return undefined
}

function transitionCueStyle(kind: RoadTransitionCue['kind'], surface: RoadPath['points'][number]['surface'], night: boolean): Pick<RoadTransitionCue, 'markCount' | 'color'> {
  if (kind !== 'surface') return { markCount: 1, color: night ? RAMP_COLOR.night : RAMP_COLOR.day }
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
  const towardRamp = kind === 'ramp-entry' ? 1 : -1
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
