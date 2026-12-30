import type { EditorState } from '@/domain/editor/editorState'
import type { Track, Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { nearestPathPoint } from '@/domain/track/pathBuilder'
import { orderedTimingGates } from '@/domain/race/raceFactory'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import { pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'

type Course = Pick<Track, 'recoveryCheckpoints'>

export function playgroundGates(track: Course, { path, start }: TrackGeometry) {
  const gates = resolveRecoveryCheckpoints(path, track.recoveryCheckpoints)
  return orderedTimingGates(gates, start.pathIndex, path.points.length, !path.closed, start.reversed)
}

export function courseSections(track: Course, geometry: TrackGeometry) {
  const { path, start } = geometry
  const timingGates = playgroundGates(track, geometry)
  const route = { path, startPathIndex: start.pathIndex, timingGates }
  const length = path.points.length
  const step = start.reversed ? -1 : 1
  const offset = (from: number, to: number) => ((to - from) * step + length) % length
  const sections = Array.from({ length: timingGates.length + 1 }, (_, index) => {
    const from = index === 0 ? start.pathIndex : pendingTimingGateIndex(route, index)
    const to = pendingTimingGateIndex(route, index + 1)
    return { gate: index + 1, from, to, span: offset(from, to) || (path.closed ? length : 0) }
  })
  function at(point: Vector2) {
    const nearest = nearestPathPoint(path, point)
    if (!nearest) return 0
    const index = sections.findIndex(segment => offset(segment.from, nearest.index) < segment.span)
    return index < 0 ? sections.length - 1 : index
  }
  function samples(index: number) {
    const segment = sections[index] ?? sections[0]
    if (!segment || !length) return []
    const points = []
    for (let i = 0; i <= segment.span; i++) {
      const point = path.points[(segment.from + i * step + length) % length]
      if (point) points.push(point)
    }
    return points
  }
  return { sections, at, samples }
}

/** Preserve custom awards on surviving checkpoints, including on reversed circuits. */
export function adjustCheckpointTimes(editor: EditorState, previous: Track, geometry: TrackGeometry): EditorState {
  const rules = editor.objectives
  if (rules?.kind !== 'time-bomb' || !rules.gateSeconds) return editor
  const before = playgroundGates(previous, geometry)
  const after = playgroundGates(editor, geometry)
  if (!after.length || before.length === after.length) return editor
  const grants = rules.gateSeconds
  const gateSeconds = after.map(gate => grants[before.indexOf(gate)] ?? rules.bonus)
  return { ...editor, objectives: { ...rules, gateSeconds } }
}
