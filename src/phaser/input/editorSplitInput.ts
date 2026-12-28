import { ROAD_GEOMETRY } from '@/domain/config'
import { appendDrawPoint, EDITOR_LIMITS, finalizeDrawGesture, surfaceForIndex, type EditorSurface } from '@/domain/editor/editorGeometry'
import { editorSplitPicker, editorSplitSnapRadius, materializeEditorRoadSections, type EditorSplitHit } from '@/domain/editor/editorRoadSplits'
import { applyEditorCommand, type EditorState } from '@/domain/editor/editorState'
import { distance } from '@/domain/geometry/math'
import type { RoadSplit, TrackPoint, Vector2 } from '@/domain/model'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { MAX_ROAD_CONTROLS } from '@/domain/track/roadSplitLimits'
import { resolveSplitAnchor, roadSplitIntervalMessage, splitAnchorAtSample } from '@/domain/track/roadSplits'
import type { EditorRoadInput, PointerSample } from './editorRoadInput'

const SPLIT_DRAG_SCREEN_PIXELS = 4
const DUPLICATE_CONTROL_DISTANCE = 0.01
const SPLIT_CONTROL_LIMIT_MESSAGE = 'The alternate road has reached the track’s control limit.'

interface SplitRoad {
  readonly source: RoadPath
  readonly path: RoadPath
  readonly controls: readonly TrackPoint[]
  readonly pick: ReturnType<typeof editorSplitPicker>
}

interface SplitDraft {
  readonly road: SplitRoad
  readonly start: EditorSplitHit
  readonly rejectExit: (index: number) => string | undefined
  readonly maximumDraftPoints: number
  readonly points: readonly TrackPoint[]
  readonly message?: string
}

interface SplitStroke {
  readonly origin: PointerSample
  points: readonly TrackPoint[]
  previewPoints: readonly TrackPoint[]
  target?: EditorSplitHit | undefined
  message?: string | undefined
}

interface EditorSplitHandle {
  readonly id: string
  readonly entry: Vector2
  readonly exit: Vector2
}

interface EditorSplitPreview {
  readonly points: readonly Vector2[]
  readonly target?: Vector2 | undefined
  readonly message?: string | undefined
  readonly selectedId?: string | undefined
}

interface SplitPointGesture {
  readonly split: RoadSplit
  readonly index: number
  readonly original: TrackPoint
  readonly origin: Vector2
  points?: readonly Vector2[] | undefined
}

interface SplitAnchorGesture {
  readonly split: RoadSplit
  readonly end: 'entry' | 'exit'
  readonly origin: Vector2
  readonly original: Vector2
  readonly fixed: Vector2
  readonly road: SplitRoad
  readonly reject: (index: number) => string | undefined
  target?: EditorSplitHit | undefined
  preview?: EditorSplitPreview | undefined
}

export class EditorSplitInput {
  private splitRoadCache: SplitRoad | undefined
  private splitHandleCache: { path: RoadPath; splits: readonly RoadSplit[]; handles: readonly EditorSplitHandle[] } | undefined
  private splitDraft: SplitDraft | undefined
  private splitStroke: SplitStroke | undefined
  private splitTap: PointerSample | undefined
  private selectedSplit: string | undefined
  private splitMessage: string | undefined
  private pointGesture: SplitPointGesture | undefined
  private anchorGesture: SplitAnchorGesture | undefined

  constructor(
    private readonly dependencies: EditorRoadInput,
    private readonly worldPosition: (pointer: PointerSample) => Vector2,
  ) {}

  hasSplitDraft(): boolean {
    return this.splitDraft !== undefined
  }

  cancelSplit(): void {
    this.splitDraft = undefined
    this.selectedSplit = undefined
    this.splitMessage = undefined
    this.abort()
  }

  splitPreview(): EditorSplitPreview | undefined {
    const tool = this.dependencies.tool()
    if (tool === 'select') return this.selectPreview()
    if (tool !== 'split') return undefined
    const draft = this.splitDraft
    const stroke = this.splitStroke
    if (draft && stroke) return { points: stroke.previewPoints, target: stroke.target?.point, message: stroke.message }
    if (draft) return { points: draft.points, message: draft.message }
    if (this.selectedSplit) return this.selectedSplitPreview()
    return this.splitMessage ? { points: [], message: this.splitMessage } : undefined
  }

  private selectPreview(): EditorSplitPreview | undefined {
    if (this.anchorGesture) return this.anchorGesture.preview
    if (this.pointGesture?.points) return { points: this.pointGesture.points }
  }

  private selectedSplitPreview(): EditorSplitPreview | undefined {
    if (!this.selectedSplit) return undefined
    const split = this.dependencies.editor().splits.find(split => split.id === this.selectedSplit)
    if (!split) return undefined
    const handle = this.splitHandles().find(handle => handle.id === split.id)
    if (!handle) return undefined
    const alternate = this.splitHandleCache?.path.splits?.find(record => record.id === split.id)
    return {
      points: alternate?.path.points ?? [handle.entry, ...split.interior, handle.exit],
      selectedId: split.id,
      message: this.splitMessage,
    }
  }

  splitHandles(): readonly EditorSplitHandle[] {
    const splits = this.dependencies.editor().splits
    if (splits.length === 0) return []
    const path = this.dependencies.path?.()
    if (!path) return []
    if (this.splitHandleCache?.path === path && this.splitHandleCache.splits === splits) return this.splitHandleCache.handles
    const handles = splits.flatMap(split => {
      const entry = path.points[resolveSplitAnchor(path, split.entry)]
      const exit = path.points[resolveSplitAnchor(path, split.exit)]
      return entry && exit ? [{ id: split.id, entry, exit }] : []
    })
    this.splitHandleCache = { path, splits, handles }
    return handles
  }

  removeSplit(): void {
    if (this.selectedSplit === undefined) return
    this.dependencies.dispatch({ type: 'remove-split', id: this.selectedSplit })
    this.selectedSplit = undefined
    this.splitMessage = undefined
  }

  private splitRoad(): SplitRoad | undefined {
    const source = this.dependencies.path?.()
    if (!source) return undefined
    const editor = this.dependencies.editor()
    const controls = editor.points
    if (this.splitRoadCache?.source === source && this.splitRoadCache.controls === controls) return this.splitRoadCache
    const stable = materializeEditorRoadSections(controls)
    const changed = source.points.some(point => stable[point.segment]?.id !== point.sectionId)
    const path = changed ? buildRoadPath(stable, editor.terrain, undefined, editor.routeKind, editor.start?.reversed) : source
    this.splitRoadCache = { source, controls, path, pick: editorSplitPicker(path) }
    return this.splitRoadCache
  }

  pointerDown(pointer: PointerSample): void {
    const draft = this.splitDraft
    if (!draft) {
      this.splitTap = pointer
      return
    }
    const last = draft.points.at(-1)
    if (!last || distance(last, this.worldPosition(pointer)) > editorSplitSnapRadius(this.dependencies.camera.zoom)) {
      this.splitDraft = { ...draft, message: draft.message ?? 'Continue from the end of the dashed road.' }
      return
    }
    this.splitStroke = { origin: pointer, points: [last], previewPoints: draft.points }
  }

  abort(): void {
    this.splitTap = undefined
    this.splitStroke = undefined
    this.pointGesture = undefined
    this.anchorGesture = undefined
  }

  selectPoint(world: Vector2, limit: number): boolean {
    const splits = this.dependencies.editor().splits
    let shortest = Math.min(limit, EDITOR_LIMITS.pointHitScreenPixels / this.dependencies.camera.zoom)
    for (const split of splits) {
      for (const [index, original] of split.interior.entries()) {
        const gap = distance(original, world)
        if (gap >= shortest) continue
        shortest = gap
        this.pointGesture = { split, index, original, origin: world }
      }
    }
    if (this.selectAnchor(world, shortest)) this.pointGesture = undefined
    return this.pointGesture !== undefined || this.anchorGesture !== undefined
  }

  private selectAnchor(world: Vector2, limit: number): boolean {
    const selected = closestSplitAnchor(this.splitHandles(), world, limit)
    if (!selected) return false
    const state = this.dependencies.editor()
    const split = state.splits.find(split => split.id === selected.handle.id)
    const road = this.splitRoad()
    if (!split || !road) return false
    const { end, handle } = selected
    const fixedEnd = end === 'entry' ? 'exit' : 'entry'
    this.anchorGesture = {
      split, end, road, origin: world, original: handle[end], fixed: handle[fixedEnd],
      reject: splitExitRejection(state, road.path, resolveSplitAnchor(road.path, split[fixedEnd]), { end, id: split.id }),
    }
    return true
  }

  previewPoint(world: Vector2): boolean {
    if (this.anchorGesture) {
      this.previewAnchor(this.anchorGesture, world)
      return true
    }
    const gesture = this.pointGesture
    if (!gesture) return false
    const handle = this.splitHandles().find(handle => handle.id === gesture.split.id)
    if (!handle || (!gesture.points && distance(world, gesture.origin) < SPLIT_DRAG_SCREEN_PIXELS / this.dependencies.camera.zoom)) return true
    const interior: Vector2[] = [...gesture.split.interior]
    interior[gesture.index] = draggedPoint(gesture, world)
    gesture.points = [handle.entry, ...interior, handle.exit]
    return true
  }

  finishPointGesture(world: Vector2): boolean {
    const anchor = this.anchorGesture
    if (anchor) {
      this.anchorGesture = undefined
      this.finishAnchor(anchor, world)
      return true
    }
    const gesture = this.pointGesture
    if (!gesture) return false
    this.pointGesture = undefined
    if (this.dependencies.tool() === 'select' && gesture.points && this.dependencies.editor().splits.includes(gesture.split)) {
      const point = draggedPoint(gesture, world)
      this.dependencies.dispatch({ type: 'move-split-point', id: gesture.split.id, index: gesture.index, point })
    }
    return true
  }

  private previewAnchor(gesture: SplitAnchorGesture, world: Vector2): void {
    const zoom = this.dependencies.camera.zoom
    if (!gesture.preview && distance(gesture.origin, world) < SPLIT_DRAG_SCREEN_PIXELS / zoom) return
    const choice = gesture.road.pick(draggedPoint(gesture, world), zoom, gesture.reject, gesture.target?.index)
    const target = choice && 'hit' in choice ? choice.hit : undefined
    gesture.target = target
    gesture.preview = {
      points: junctionPreviewPoints(gesture, target?.point ?? gesture.original),
      target: target?.point,
      message: choice && 'message' in choice ? choice.message : undefined,
    }
  }

  private finishAnchor(gesture: SplitAnchorGesture, world: Vector2): void {
    const state = this.dependencies.editor()
    if (!gesture.target || this.dependencies.tool() !== 'select' || !state.splits.includes(gesture.split)) return
    const radius = editorSplitSnapRadius(this.dependencies.camera.zoom)
    if (distance(draggedPoint(gesture, world), gesture.target.point) > radius) return
    const anchor = splitAnchorAtSample(gesture.road.path, gesture.target.index)
    if (anchor) this.dependencies.dispatch({ type: 'move-split-anchor', id: gesture.split.id, end: gesture.end, anchor })
  }

  pointerMove(pointer: PointerSample): void {
    this.beginSplitDrag(pointer)
    const { splitDraft: draft, splitStroke: stroke } = this
    if (!draft || !stroke || distance(pointer, stroke.origin) < SPLIT_DRAG_SCREEN_PIXELS && stroke.points.length === 1) return
    const world = this.worldPosition(pointer)
    const zoom = this.dependencies.camera.zoom
    const surface = this.dependencies.surface()
    const points = appendDrawPoint(stroke.points, world, surface, zoom)
    if (draft.points.length + points.length - 1 > draft.maximumDraftPoints) {
      stroke.target = undefined
      stroke.message = SPLIT_CONTROL_LIMIT_MESSAGE
      return
    }
    stroke.points = points
    this.updateStrokePreview(draft, stroke, world, zoom, surface)
  }

  private updateStrokePreview(draft: SplitDraft, stroke: SplitStroke, world: Vector2, zoom: number, surface: EditorSurface): void {
    const choice = draft.road.pick(world, zoom, draft.rejectExit, stroke.target?.index)
    stroke.target = choice && 'hit' in choice ? choice.hit : undefined
    stroke.message = choice && 'message' in choice ? choice.message : undefined
    const cursor = stroke.target?.point ?? { ...world, surface: surfaceForIndex(surface, draft.points.length + stroke.points.length) }
    stroke.previewPoints = [...draft.points, ...stroke.points.slice(1, -1), cursor]
  }

  pointerUp(pointer: PointerSample): void {
    if (this.dependencies.tool() !== 'split') {
      this.abort()
      return
    }
    const { splitDraft: draft, splitStroke: stroke, splitTap: tap } = this
    this.abort()
    const world = this.worldPosition(pointer)
    if (draft && stroke) this.finishSplitStroke(draft, stroke, world, pointer)
    else if (tap && distance(tap, pointer) < SPLIT_DRAG_SCREEN_PIXELS) this.selectSplitStart(world)
  }

  private beginSplitDrag(pointer: PointerSample): void {
    const tap = this.splitTap
    if (!tap || distance(pointer, tap) < SPLIT_DRAG_SCREEN_PIXELS) return
    this.splitTap = undefined
    this.selectSplitStart(this.worldPosition(tap), false)
    if (this.splitDraft) this.pointerDown(tap)
  }

  private selectSplitStart(world: Vector2, selectHandle = true): void {
    const editor = this.dependencies.editor()
    this.selectedSplit = selectHandle ? this.splitHandleAt(world) : undefined
    this.splitMessage = undefined
    if (this.selectedSplit) return
    const road = this.splitRoad()
    const pick = road?.pick(world, this.dependencies.camera.zoom, index => splitDepartureMessage(road.path, editor.routeKind, index))
    if (!road || !pick || !('hit' in pick)) {
      this.splitMessage = pick && 'message' in pick ? pick.message : 'Tap the existing road to start a split.'
      return
    }
    this.beginSplitDraft(editor, road, pick.hit)
  }

  private splitHandleAt(world: Vector2): string | undefined {
    let shortest = editorSplitSnapRadius(this.dependencies.camera.zoom)
    let selected: string | undefined
    for (const handle of this.splitHandles()) {
      const gap = Math.min(distance(handle.entry, world), distance(handle.exit, world))
      if (gap > shortest) continue
      shortest = gap
      selected = handle.id
    }
    return selected
  }

  private beginSplitDraft(editor: EditorState, road: SplitRoad, start: EditorSplitHit): void {
    const existingControls = editor.splits.reduce((count, split) => count + split.interior.length, editor.points.length)
    if (existingControls >= MAX_ROAD_CONTROLS) {
      this.splitMessage = SPLIT_CONTROL_LIMIT_MESSAGE
      return
    }
    this.splitDraft = {
      road, start, points: [start.point],
      maximumDraftPoints: MAX_ROAD_CONTROLS - existingControls + 2,
      rejectExit: splitExitRejection(editor, road.path, start.index),
    }
  }

  private finishSplitStroke(draft: SplitDraft, stroke: SplitStroke, world: Vector2, pointer: PointerSample): void {
    if (stroke.points.length === 1 && distance(pointer, stroke.origin) < SPLIT_DRAG_SCREEN_PIXELS) return
    if (stroke.message === SPLIT_CONTROL_LIMIT_MESSAGE) {
      this.keepUnsnappedStroke(draft, stroke, world, stroke.message)
      return
    }
    const zoom = this.dependencies.camera.zoom
    const choice = draft.road.pick(world, zoom, draft.rejectExit, stroke.target?.index)
    const target = choice && 'hit' in choice ? choice.hit : undefined
    if (target && target.distance <= editorSplitSnapRadius(zoom)) {
      this.finishSnappedStroke(draft, stroke, world, target, zoom)
      return
    }
    const message = choice && 'message' in choice ? choice.message : stroke.message
    this.keepUnsnappedStroke(draft, stroke, world, message ?? 'Continue drawing to a highlighted return.')
  }

  private finishSnappedStroke(draft: SplitDraft, stroke: SplitStroke, world: Vector2, target: EditorSplitHit, zoom: number): void {
    const snapped = completeSplitStroke(draft.points, stroke.points, target.point, zoom, true)
    const rejection = this.commitSplit(draft, target, snapped)
    if (rejection !== undefined) this.keepUnsnappedStroke(draft, stroke, world, rejection)
  }

  private keepUnsnappedStroke(draft: SplitDraft, stroke: SplitStroke, world: Vector2, message: string): void {
    const zoom = this.dependencies.camera.zoom
    const surface = surfaceForIndex(this.dependencies.surface(), draft.points.length + stroke.points.length - 1)
    const points = completeSplitStroke(draft.points, stroke.points, { ...world, surface }, zoom, false)
    this.splitDraft = points.length > draft.maximumDraftPoints
      ? { ...draft, message: SPLIT_CONTROL_LIMIT_MESSAGE }
      : { ...draft, points, message }
  }

  private commitSplit(draft: SplitDraft, target: EditorSplitHit, points: readonly TrackPoint[]): string | undefined {
    const state = this.dependencies.editor()
    if (state.points !== draft.road.controls) return 'The main road changed. Cancel this draft and start a new split.'
    const first = splitAnchorAtSample(draft.road.path, draft.start.index)
    const second = splitAnchorAtSample(draft.road.path, target.index)
    if (!first || !second) return 'Choose a return on the main road.'
    const reverseStroke = target.index < draft.start.index
    const interior = points.slice(1, -1)
    const split = {
      id: nextSplitId(state.splits),
      entry: reverseStroke ? second : first,
      exit: reverseStroke ? first : second,
      interior: reverseStroke ? interior.reverse() : interior,
    }
    const command = { type: 'add-split', split } as const
    this.splitDraft = undefined
    this.dependencies.dispatch(command)
    const committed = this.dependencies.editor()
    if (committed.splits.some(record => record.id === split.id)) {
      this.selectedSplit = split.id
      this.splitMessage = movedCheckpointMessage(state.recoveryCheckpoints, committed.recoveryCheckpoints)
      return undefined
    }
    return applyEditorCommand(state, command).rejection?.message ?? 'Choose another return for this split.'
  }

}

function movedCheckpointMessage(before: readonly number[], after: readonly number[]): string | undefined {
  if (before === after) return
  const moved = before.filter(ratio => !after.includes(ratio)).length
  if (moved === 1) return 'Checkpoint moved after the split.'
  if (moved > 1) return 'Checkpoints moved after the split.'
}

function draggedPoint(gesture: { readonly origin: Vector2; readonly original: Vector2 }, world: Vector2): Vector2 {
  return { x: gesture.original.x + world.x - gesture.origin.x, y: gesture.original.y + world.y - gesture.origin.y }
}

function junctionPreviewPoints(gesture: SplitAnchorGesture, candidate: Vector2): readonly Vector2[] {
  const entry = gesture.end === 'entry' ? candidate : gesture.fixed
  const exit = gesture.end === 'exit' ? candidate : gesture.fixed
  return [entry, ...gesture.split.interior, exit]
}

function closestSplitAnchor(handles: readonly EditorSplitHandle[], world: Vector2, limit: number) {
  let selected: { handle: EditorSplitHandle; end: 'entry' | 'exit' } | undefined
  let shortest = limit
  for (const handle of handles) {
    const entry = distance(handle.entry, world)
    const exit = distance(handle.exit, world)
    const gap = Math.min(entry, exit)
    if (gap > shortest) continue
    shortest = gap
    selected = { handle, end: entry <= exit ? 'entry' : 'exit' }
  }
  return selected
}

function completeSplitStroke(
  previous: readonly TrackPoint[], stroke: readonly TrackPoint[], tip: TrackPoint, zoom: number, snapped: boolean,
): readonly TrackPoint[] {
  const last = stroke.at(-1)
  const threshold = snapped ? EDITOR_LIMITS.drawGapScreenPixels / zoom : DUPLICATE_CONTROL_DISTANCE
  const controls = last && stroke.length > 1 && distance(last, tip) < threshold ? stroke.slice(0, -1) : stroke
  const simplified = finalizeDrawGesture([...controls, tip], 1, zoom)
  return [...previous, ...simplified.slice(1, -1), tip]
}

function splitDepartureMessage(path: RoadPath, kind: EditorState['routeKind'], index: number): string | undefined {
  if (kind === 'circuit' && !path.closed) return 'Close the circuit before drawing a split.'
  const sample = path.points[index]
  if (!sample || sample.distance === 0 || sample.distance === path.totalLength) return 'Start the split further along the road.'
  if (sample.structure !== 'surface' || path.roadSurface.at(index).height > 0) return 'Start the split on level ground.'
}

function splitExitRejection(
  state: EditorState, path: RoadPath, fixed: number, moving?: { readonly end: 'entry' | 'exit'; readonly id: string },
) {
  const existing = state.splits.filter(split => split.id !== moving?.id)
    .map(split => ({ entry: resolveSplitAnchor(path, split.entry), exit: resolveSplitAnchor(path, split.exit) }))
  // New splits can relocate bypassed gates on commit. Moving a junction preserves its gates.
  const gates = moving ? state : { ...state, recoveryCheckpoints: [] }
  const reasons = new Map<number, string | undefined>()
  return (index: number): string | undefined => {
    if (reasons.has(index)) return reasons.get(index)
    const before = moving ? moving.end === 'entry' : index < fixed
    const first = before ? index : fixed
    const second = before ? fixed : index
    const message = splitIntervalRejection(gates, path, first, second, existing)
    reasons.set(index, message)
    return message
  }
}

function splitIntervalRejection(
  state: EditorState, path: RoadPath, first: number, second: number, existing: readonly { entry: number; exit: number }[],
): string | undefined {
  if (first >= second) return 'Rejoin after the split.'
  const firstPoint = path.points[first]
  const secondPoint = path.points[second]
  if (!firstPoint || !secondPoint || secondPoint.distance - firstPoint.distance < ROAD_GEOMETRY.surfaceWidth) return 'Rejoin farther along the road.'
  if (existing.some(split => split.entry <= second && split.exit >= first)) return 'Choose a return away from the other split.'
  return roadSplitIntervalMessage(state, path, first, second)
}

function nextSplitId(splits: readonly RoadSplit[]): string {
  const ids = new Set(splits.map(split => split.id))
  let index = 1
  while (ids.has(`split-${index}`)) index += 1
  return `split-${index}`
}
