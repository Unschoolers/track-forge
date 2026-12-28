import { describe, expect, it } from 'vitest'
import {
  applyEditorCommand,
  createEditorState,
  patchEditorState,
  reduceEditor,
} from '@/domain/editor/editorState'
import { buildRoadPath, nearestPathPoint } from '@/domain/track/pathBuilder'
import type { TrackPoint } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { paintTerrain } from '@/domain/terrain/terrainField'
import { splitStage } from '../fixtures/splitStage'

const square: TrackPoint[] = [
  { x: 0, y: 0, surface: 'street' },
  { x: 100, y: 0, surface: 'street' },
  { x: 100, y: 100, surface: 'dirt' },
  { x: 0, y: 100, surface: 'ice' },
  { x: 0, y: 0, surface: 'street' },
]

describe('cached split sections', () => {
  it('rejects topology changes inside an anchored section and keeps unrelated insertion available', () => {
    const track = splitStage()
    const editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
    const rejected = applyEditorCommand(editor, {
      type: 'insert-point', index: 4, point: { x: 345, y: 0, surface: 'street' },
    })
    expect(rejected.rejection?.code).toBe('invalid-split')
    expect(rejected.state).toBe(editor)
    const accepted = applyEditorCommand(editor, {
      type: 'insert-point', index: 15, point: { x: 1445, y: 0, surface: 'street' },
    })
    expect(accepted.rejection).toBeNull()
    expect(accepted.state.splits).toBe(editor.splits)
    expect(new Set(accepted.state.points.map(point => point.id)).size).toBe(accepted.state.points.length)
  })

  it('rejects a junction drag that would put the return before the departure', () => {
    const track = splitStage()
    const editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
    const result = applyEditorCommand(editor, {
      type: 'move-split-anchor', id: 'detour', end: 'exit', anchor: { sectionId: 'road-2', fraction: 0 },
    })
    expect(result.rejection?.code).toBe('invalid-split')
    expect(result.state).toBe(editor)
  })
})

describe('buildRoadPath', () => {
  it('samples a closed path with finite cumulative distance', () => {
    const path = buildRoadPath(square, EMPTY_TERRAIN)
    expect(path.points.length).toBeGreaterThan(square.length)
    expect(path.totalLength).toBeGreaterThan(300)
    expect(path.points.every((point) => Number.isFinite(point.distance))).toBe(
      true,
    )
    const nearest = nearestPathPoint(path, { x: 50, y: 4 })
    expect(nearest?.distance).toBeLessThan(18)
    expect(nearest?.point.x).toBeCloseTo(50, -1)
  })

  it('keeps clustered corner samples finite without reversing tangents', () => {
    const clustered: readonly TrackPoint[] = [
      { x: 0, y: 0, surface: 'street' },
      { x: 180, y: 0, surface: 'street' },
      { x: 188, y: 1, surface: 'street' },
      { x: 190, y: 12, surface: 'street' },
      { x: 190, y: 190, surface: 'street' },
    ]
    const path = buildRoadPath(clustered, EMPTY_TERRAIN)

    expect(path.points.every(
      (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
    )).toBe(true)
    for (let index = 1; index < path.points.length; index += 1) {
      const previous = path.points[index - 1]
      const current = path.points[index]
      if (!previous || !current) continue
      const source = clustered[current.segment]
      const target = clustered[current.segment + 1]
      if (!source || !target) continue
      const sampleX = current.x - previous.x
      const sampleY = current.y - previous.y
      const chordX = target.x - source.x
      const chordY = target.y - source.y
      expect(sampleX * chordX + sampleY * chordY).toBeGreaterThanOrEqual(-0.01)
    }
    const headings: number[] = []
    for (let index = 1; index < path.points.length; index += 1) {
      const previous = path.points[index - 1]
      const current = path.points[index]
      if (!previous || !current) continue
      headings.push(Math.atan2(current.y - previous.y, current.x - previous.x))
    }
    const largestHeadingStep = headings.slice(1).reduce(
      (largest, heading, index) => {
        const previous = headings[index] ?? heading
        const difference = Math.abs(
          Math.atan2(
            Math.sin(heading - previous),
            Math.cos(heading - previous),
          ),
        )
        return Math.max(largest, difference)
      },
      0,
    )
    expect(largestHeadingStep).toBeLessThan(0.24)
  })
})

describe('reduceEditor', () => {
  it('applies and erases only outgoing section decorations while preserving other point properties', () => {
    const source = { id: 'section', x: 0, y: 0, surface: 'dirt', structure: 'surface', curve: 'corner', tension: 0.8 } as const
    const endpoint = { id: 'finish', x: 100, y: 0, surface: 'street' } as const
    const initial = createEditorState([source, endpoint], [], undefined, undefined, { routeKind: 'point-to-point' })
    const paint = { type: 'paint-section-decoration', indices: [0, 0, -1, 1], decoration: 'curbs' } as const
    const painted = reduceEditor(initial, paint)
    expect(painted.points).toEqual([{ ...source, decoration: 'curbs' }, endpoint])
    expect(painted.points[1]).toBe(endpoint)
    expect(reduceEditor(painted, paint)).toBe(painted)

    const erased = reduceEditor(painted, { ...paint, decoration: 'erase' })
    expect(erased.points).toEqual(initial.points)
    expect(erased.points[0]).not.toHaveProperty('decoration')
  })

  it('blocks decorations on structures but can erase a mark after structure conversion', () => {
    const base = { x: 0, y: 0, surface: 'street' } as const
    const initial = createEditorState([
      { ...base, structure: 'overpass', decoration: 'arrows' },
      { ...base, x: 100, structure: 'jump' },
      { ...base, x: 200 },
    ])
    expect(reduceEditor(initial, { type: 'paint-section-decoration', indices: [0, 1], decoration: 'crosswalk' })).toBe(initial)
    const erased = reduceEditor(initial, { type: 'paint-section-decoration', indices: [0], decoration: 'erase' })
    expect(erased.points[0]).toEqual({ ...base, structure: 'overpass' })
  })

  it('merges partial editor patches through one history path', () => {
    const initial = createEditorState(
      square,
      [{ x: 50, y: 150 }],
      { ratio: 0.25, reversed: true },
    )
    const points = initial.points.map((point, index) =>
      index === 0 ? { ...point, x: 12 } : point,
    )

    const next = patchEditorState(initial, { points })

    expect(next.points).toBe(points)
    expect(next.trees).toBe(initial.trees)
    expect(next.start).toBe(initial.start)
    expect(next.history).toHaveLength(1)
  })

  it('applies edits immutably and supports undo and redo', () => {
    const initial = createEditorState(square)
    const drawn = reduceEditor(initial, {
      type: 'add-point',
      point: { x: 20, y: 20, surface: 'street' },
    })
    const painted = reduceEditor(drawn, {
      type: 'paint-point',
      index: 0,
      surface: 'ice',
    })
    const undone = reduceEditor(painted, { type: 'undo' })
    const redone = reduceEditor(undone, { type: 'redo' })

    expect(initial.points).toHaveLength(5)
    expect(drawn.points).toHaveLength(6)
    expect(painted.points[0]?.surface).toBe('ice')
    expect(undone.points[0]?.surface).toBe('street')
    expect(redone.points[0]?.surface).toBe('ice')
  })

  it('caps history and safely ignores invalid indices', () => {
    let state = createEditorState(square)
    for (let index = 0; index < 60; index += 1) {
      state = reduceEditor(state, {
        type: 'add-tree',
        tree: { x: index, y: index },
      })
    }
    const unchanged = reduceEditor(state, {
      type: 'move-point',
      index: 999,
      point: { x: 1, y: 1 },
    })

    expect(state.history).toHaveLength(50)
    expect(unchanged).toBe(state)
  })

  it('rejects non-finite and in-water tree placement at the domain boundary', () => {
    const terrain = paintTerrain(
      EMPTY_TERRAIN,
      [{ column: 0, row: 0 }],
      'water',
    )
    const initial = createEditorState([], [], undefined, terrain)

    expect(
      reduceEditor(initial, {
        type: 'add-tree',
        tree: { x: Number.NaN, y: 16 },
      }),
    ).toBe(initial)
    expect(
      reduceEditor(initial, {
        type: 'add-tree',
        tree: { x: 16, y: 16 },
      }),
    ).toBe(initial)

    const dry = reduceEditor(initial, {
      type: 'add-tree',
      tree: { x: 48, y: 16 },
    })
    expect(dry.trees).toEqual([{ x: 48, y: 16 }])
    expect(dry.history).toHaveLength(1)
  })

  it('reports out-of-bounds terrain paint without changing editor state', () => {
    const initial = createEditorState()
    const result = applyEditorCommand(initial, {
      type: 'paint-terrain',
      cells: [{ column: 2_049, row: 0 }],
      kind: 'hill',
    })

    expect(result).toEqual({
      state: initial,
      rejection: expect.objectContaining({
        code: 'terrain-coordinate-bounds',
      }),
    })
  })

  it('records a multi-sample gesture as one undo step', () => {
    let state = reduceEditor(createEditorState(), {
      type: 'begin-gesture',
    })
    for (let index = 0; index < 20; index += 1) {
      state = reduceEditor(state, {
        type: 'add-point',
        point: { x: index * 30, y: 0, surface: 'street' },
      })
    }
    state = reduceEditor(state, { type: 'end-gesture' })

    expect(state.points).toHaveLength(20)
    expect(state.history).toHaveLength(1)
    expect(reduceEditor(state, { type: 'undo' }).points).toEqual([])
  })

  it('undoes and redoes an interrupted in-flight gesture', () => {
    const initial = createEditorState(square)
    const editing = reduceEditor(
      reduceEditor(initial, { type: 'begin-gesture' }),
      {
        type: 'move-point',
        index: 0,
        point: { x: 55, y: 66 },
      },
    )

    const undone = reduceEditor(editing, { type: 'undo' })
    const redone = reduceEditor(undone, { type: 'redo' })

    expect(undone.points).toEqual(square)
    expect(undone.gestureStart).toBeNull()
    expect(redone.points[0]).toMatchObject({ x: 55, y: 66 })
  })

  it('finalizes a draw gesture inside the same undo transaction', () => {
    let state = reduceEditor(createEditorState(), { type: 'begin-gesture' })
    for (let index = 0; index < 40; index += 1) {
      state = reduceEditor(state, {
        type: 'add-point',
        point: {
          x: index * 10,
          y: Math.sin(index) * 2,
          surface: 'street',
        },
      })
    }
    state = reduceEditor(state, {
      type: 'finalize-draw',
      startIndex: 0,
      zoom: 1,
    })
    state = reduceEditor(state, { type: 'end-gesture' })

    expect(state.points.length).toBeLessThanOrEqual(5)
    expect(state.history).toHaveLength(1)
    expect(reduceEditor(state, { type: 'undo' }).points).toEqual([])
  })

  it('does not add history for a gesture that changes nothing', () => {
    let state = reduceEditor(createEditorState(square), {
      type: 'begin-gesture',
    })
    state = reduceEditor(state, {
      type: 'move-point',
      index: 999,
      point: { x: 4, y: 5 },
    })
    state = reduceEditor(state, { type: 'end-gesture' })

    expect(state.history).toEqual([])
  })

  it('expands the editable world and undoes it atomically', () => {
    const initial = createEditorState(square, [{ x: 50, y: 150 }])
    const expanded = reduceEditor(initial, {
      type: 'expand',
      factor: 2,
    })

    expect(expanded.points[0]).toEqual({ x: -50, y: -75, surface: 'street' })
    expect(expanded.trees[0]).toEqual({ x: 50, y: 225 })
    expect(reduceEditor(expanded, { type: 'undo' }).points).toEqual(square)
  })

  it('paints several elevated sections as one undoable gesture', () => {
    let state = reduceEditor(createEditorState(square), {
      type: 'begin-gesture',
    })
    state = reduceEditor(state, {
      type: 'paint-section-structure',
      index: 0,
      structure: 'overpass',
    })
    state = reduceEditor(state, {
      type: 'paint-section-structure',
      index: 1,
      structure: 'overpass',
    })
    state = reduceEditor(state, { type: 'end-gesture' })

    expect(state.points.slice(0, 2).map((point) => point.structure)).toEqual([
      'overpass',
      'overpass',
    ])
    expect(reduceEditor(state, { type: 'undo' }).points).toEqual(square)
  })

  it('raises stable section ids in one repair snapshot and ignores repeats', () => {
    const points = square.map((point, index) => ({
      ...point,
      id: `section-${index}`,
    }))
    const initial = createEditorState(points)
    const repaired = reduceEditor(initial, {
      type: 'apply-track-repair',
      repair: {
        type: 'raise-road-sections',
        sectionIds: ['section-0', 'section-1'],
      },
    })
    const repeated = reduceEditor(repaired, {
      type: 'apply-track-repair',
      repair: {
        type: 'raise-road-sections',
        sectionIds: ['section-0', 'section-1'],
      },
    })

    expect(repaired.points.slice(0, 2).map(({ structure }) => structure))
      .toEqual(['overpass', 'overpass'])
    expect(repaired.history).toHaveLength(1)
    expect(repeated).toBe(repaired)
  })

  it('uses crossing shortcuts to paint the selected branch sections', () => {
    const raised = reduceEditor(createEditorState(square), {
      type: 'set-crossing-sections',
      firstSegment: 0,
      secondSegment: 2,
      upperSegment: 2,
    })
    const flat = reduceEditor(raised, {
      type: 'set-crossing-sections',
      firstSegment: 0,
      secondSegment: 2,
      upperSegment: null,
    })

    expect(raised.points[0]?.structure).toBe('surface')
    expect(raised.points[2]?.structure).toBe('overpass')
    expect(flat.points[2]?.structure).toBe('surface')
  })

  it('edits curve intent and clamps point tension', () => {
    const initial = createEditorState(square)
    const corner = reduceEditor(initial, {
      type: 'set-point-curve',
      index: 1,
      curve: 'corner',
    })
    const tensioned = reduceEditor(corner, {
      type: 'set-point-tension',
      index: 1,
      tension: 2,
    })

    expect(tensioned.points[1]).toMatchObject({
      curve: 'corner',
      tension: 1,
    })
    expect(reduceEditor(tensioned, { type: 'undo' }).points[1]?.curve).toBe(
      'corner',
    )
  })
})

describe('scenery editing', () => {
  it('moves visible scenery as one undoable edit and rejects invalid moves', () => {
    const initial = createEditorState([], [], undefined, EMPTY_TERRAIN, {
      environmentId: 'cityscape',
      scenery: [{ kind: 'city-house', x: 20, y: 20 }, { kind: 'desert-cactus', x: 50, y: 50 }],
    })
    const moved = reduceEditor(initial, { type: 'move-scenery-prop', index: 0, position: { x: 40, y: 40 } })
    expect(moved.scenery).toEqual([{ kind: 'city-house', x: 40, y: 40 }, initial.scenery[1]])
    expect(reduceEditor(moved, { type: 'undo' }).scenery).toEqual(initial.scenery)
    expect(reduceEditor(reduceEditor(moved, { type: 'undo' }), { type: 'redo' }).scenery).toEqual(moved.scenery)
    expect(reduceEditor(moved, { type: 'move-scenery-prop', index: 0, position: { x: 40, y: 40 } })).toBe(moved)
    expect(reduceEditor(moved, { type: 'move-scenery-prop', index: 1, position: { x: 1, y: 1 } })).toBe(moved)
    expect(reduceEditor(moved, { type: 'move-scenery-prop', index: 0, position: { x: Infinity, y: 1 } })).toBe(moved)
    expect(reduceEditor(moved, { type: 'clear' }).scenery).toEqual([])
    expect(reduceEditor(moved, { type: 'clear' }).environmentId).toBe('cityscape')
  })
})

describe('scenery constraints and expansion', () => {
  it('rejects wet placements and transforms scenery using the existing center or its own bounds', () => {
    const terrain = paintTerrain(EMPTY_TERRAIN, [{ column: 0, row: 0 }], 'water')
    const initial = createEditorState([], [], undefined, terrain, { environmentId: 'desert', scenery: [{ kind: 'desert-cactus', x: 40, y: 40 }, { kind: 'desert-boulder', x: 80, y: 80 }] })
    expect(reduceEditor(initial, { type: 'move-scenery-prop', index: 0, position: { x: 16, y: 16 } })).toBe(initial)
    const expanded = reduceEditor(initial, { type: 'expand', factor: 2 })
    expect(expanded.scenery.map(({ x, y }) => ({ x, y }))).toEqual([{ x: 20, y: 20 }, { x: 100, y: 100 }])
    const withRoad = createEditorState(square, [], undefined, EMPTY_TERRAIN, { environmentId: 'desert', scenery: [{ kind: 'desert-cactus', x: 200, y: 50 }] })
    expect(reduceEditor(withRoad, { type: 'expand', factor: 2 }).scenery[0]).toEqual({ kind: 'desert-cactus', x: 350, y: 50 })
  })
  it('moves legacy trees in any theme and restores them on gesture cancellation', () => {
    const initial = createEditorState([], [{ x: 40, y: 40 }], undefined, EMPTY_TERRAIN, { environmentId: 'cityscape' })
    const moving = reduceEditor(reduceEditor(initial, { type: 'begin-gesture' }), { type: 'move-tree', index: 0, position: { x: 60, y: 60 } })
    expect(moving.trees[0]).toEqual({ x: 60, y: 60 })
    expect(reduceEditor(moving, { type: 'cancel-gesture' }).trees).toEqual(initial.trees)
  })
})

describe('scenery placement feedback', () => {
  it('reports invalid coordinates and exhausted scenery capacity', () => {
    const initial = createEditorState([], [], undefined, EMPTY_TERRAIN, { environmentId: 'desert' })
    const prop = { kind: 'desert-cactus' as const, x: 0, y: 0 }
    expect(applyEditorCommand(initial, { type: 'add-scenery-prop', prop: { ...prop, x: Infinity } }).rejection?.code).toBe('invalid-scenery-position')
    const full = createEditorState([], [], undefined, EMPTY_TERRAIN, { environmentId: 'desert', scenery: Array.from({ length: 256 }, () => prop) })
    expect(applyEditorCommand(full, { type: 'add-scenery-prop', prop }).rejection?.code).toBe('scenery-capacity')
  })
})


describe('route kind authoring', () => {
  it('keeps open endpoints and makes route conversion undoable', () => {
    const points = [
      { x: 0, y: 0, surface: 'street' as const },
      { x: 100, y: 0, surface: 'street' as const },
      { x: 120, y: 20, surface: 'street' as const },
      { x: 120, y: 50, surface: 'street' as const },
      { x: 100, y: 100, surface: 'street' as const },
      { x: 70, y: 120, surface: 'street' as const },
      { x: 40, y: 120, surface: 'street' as const },
      { x: 10, y: 100, surface: 'street' as const },
      { x: 0, y: 50, surface: 'street' as const },
      { x: 5, y: 5, surface: 'street' as const },
    ]
    const circuit = createEditorState(points)
    const open = reduceEditor(circuit, { type: 'set-route-kind', routeKind: 'point-to-point' })
    expect(reduceEditor(open, { type: 'normalize-loop' }).points).toEqual(points)
    expect(reduceEditor(open, { type: 'reverse-track-direction' })).toBe(open)
    expect(reduceEditor(open, { type: 'set-track-start', ratio: 0.5 })).toBe(open)
    const undone = reduceEditor(open, { type: 'undo' })
    expect(undone.routeKind).toBe('circuit')
    expect(reduceEditor(undone, { type: 'redo' }).routeKind).toBe('point-to-point')
    expect(reduceEditor(circuit, { type: 'normalize-loop' }).points.at(-1)).toMatchObject({ x: 0, y: 0 })
  })
})


describe('automatic checkpoint authoring', () => {
  const roadPoint = (index: number): TrackPoint => ({ x: index * 100, y: 0, surface: 'street' })

  it('generates one visible checkpoint per ten drawn points and keeps its location as road extends', () => {
    let editor = createEditorState([], [], undefined, EMPTY_TERRAIN, {
      routeKind: 'point-to-point', autoCheckpoints: true,
    })
    for (let index = 0; index < 9; index += 1) editor = reduceEditor(editor, { type: 'add-point', point: roadPoint(index) })
    expect(editor.recoveryCheckpoints).toHaveLength(0)
    editor = reduceEditor(editor, { type: 'add-point', point: roadPoint(9) })
    expect(editor.recoveryCheckpoints).toHaveLength(1)
    for (let index = 10; index < 20; index += 1) editor = reduceEditor(editor, { type: 'add-point', point: roadPoint(index) })
    expect(editor.recoveryCheckpoints).toHaveLength(2)
    const path = buildRoadPath(editor.points, editor.terrain, undefined, 'point-to-point')
    const markers = editor.recoveryCheckpoints.map(ratio => path.points.find(point => point.distance >= ratio * path.totalLength)?.x)
    expect(markers[0]).toBeCloseTo(800, -1)
    expect(markers[1]).toBeCloseTo(1800, -1)
  })

  it('preserves removal and manual reposition while continuing to generate new markers', () => {
    let editor = createEditorState([], [], undefined, EMPTY_TERRAIN, {
      routeKind: 'point-to-point', autoCheckpoints: true,
    })
    for (let index = 0; index < 10; index += 1) editor = reduceEditor(editor, { type: 'add-point', point: roadPoint(index) })
    const first = editor.recoveryCheckpoints[0]
    if (first === undefined) throw new Error('Missing generated checkpoint')
    editor = reduceEditor(editor, { type: 'move-recovery-checkpoint', from: first, to: 0.5 })
    expect(editor.recoveryCheckpoints).toEqual([0.5])
    editor = reduceEditor(editor, { type: 'toggle-recovery-checkpoint', ratio: 0.5 })
    expect(editor.recoveryCheckpoints).toHaveLength(0)
    for (let index = 10; index < 20; index += 1) editor = reduceEditor(editor, { type: 'add-point', point: roadPoint(index) })
    expect(editor.recoveryCheckpoints).toHaveLength(1)
    const restored = reduceEditor(editor, { type: 'undo' })
    expect(restored.recoveryCheckpoints).toHaveLength(0)
  })

  it('adds the first automatic checkpoint when stroke spacing crosses ten points at release', () => {
    const sparse = square.map(point => ({ ...point, x: point.x * 3, y: point.y * 3 }))
    const finish = (autoCheckpoints: boolean, recoveryCheckpoints: number[]) => {
      const draft = createEditorState(sparse, [], undefined, EMPTY_TERRAIN, { autoCheckpoints, recoveryCheckpoints })
      return reduceEditor(draft, { type: 'finalize-draw', startIndex: 0, zoom: 1 })
    }
    const automatic = finish(true, [])
    expect(automatic.points.length).toBeGreaterThan(10)
    expect(automatic.recoveryCheckpoints).toHaveLength(1)
    expect(finish(false, []).recoveryCheckpoints).toEqual([])
    expect(finish(true, [0.25]).recoveryCheckpoints).toEqual([0.25])
  })

  it('keeps legacy tracks in manual mode unless auto checkpoint authoring is enabled', () => {
    let editor = createEditorState([], [], undefined, EMPTY_TERRAIN, { routeKind: 'point-to-point' })
    for (let index = 0; index < 20; index += 1) editor = reduceEditor(editor, { type: 'add-point', point: roadPoint(index) })
    expect(editor.autoCheckpoints).toBe(false)
    expect(editor.recoveryCheckpoints).toEqual([])
  })
})
