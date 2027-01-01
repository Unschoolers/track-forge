import { describe, expect, it } from 'vitest'
import { createEditorState, reduceEditor } from '@/domain/editor/editorState'
import { EditorInputController } from '@/phaser/input/editorInput'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { driftRoadIssue } from '@/domain/track/driftTrack'

function roadEditor(zoom: number, drift: boolean, routeKind: 'point-to-point' | 'circuit' = 'point-to-point') {
  let state = createEditorState([], [], undefined, undefined, {
    routeKind,
    ...(drift ? { drift: { seconds: 60, laps: 1 } } : {}),
  })
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom }, tool: () => 'draw', surface: () => 'street',
    editor: () => state, dispatch: command => { state = reduceEditor(state, command) },
  })
  return {
    input, state: () => state,
    controls: () => state.points.map(({ x, y, surface }) => ({ x, y, surface })),
  }
}

describe('Race and Drift road input', () => {
  it.each([0.25, 1, 2])('samples the same finger path at zoom %s and commits once', zoom => {
    const race = roadEditor(zoom, false)
    const drift = roadEditor(zoom, true)
    const start = { id: 1, x: 45, y: 205 }
    race.input.pointerDown(start)
    drift.input.pointerDown(start)
    const samples = [{ x: 80, y: 205 }, { x: 130, y: 212 }, { x: 195, y: 236 },
      { x: 260, y: 272 }, { x: 320, y: 298 }, { x: 364, y: 312 }]
    for (const sample of samples) {
      race.input.pointerMove({ id: 1, ...sample })
      drift.input.pointerMove({ id: 1, ...sample })
      expect(drift.controls()).toEqual(race.controls())
    }
    expect(race.controls().length).toBeGreaterThan(2)
    for (const editor of [race, drift]) {
      editor.input.pointerUp({ id: 1, x: 364, y: 312 })
      expect(editor.state().history).toHaveLength(1)
      expect(reduceEditor(editor.state(), { type: 'undo' }).points).toEqual([])
    }
    expect(drift.controls()).toEqual(race.controls())
    expect(driftRoadIssue(drift.state(), { seconds: 60, laps: 1 })).toBeUndefined()
  })

  it('snaps a zoomed circuit to the same seam and builds the same centerline', () => {
    const drawLoop = (drift: boolean) => {
      const { input, state, controls } = roadEditor(2, drift, 'circuit')
      input.pointerDown({ id: 1, x: 100, y: 100 })
      for (const [x, y] of [[900, 100], [900, 800], [100, 800], [110, 110]] as const) {
        input.pointerMove({ id: 1, x, y })
      }
      input.pointerUp({ id: 1, x: 110, y: 110 })
      const road = state()
      expect(controls().at(-1)).toEqual(controls()[0])
      expect(road.history).toHaveLength(1)
      if (drift) expect(driftRoadIssue(road, { seconds: 60, laps: 1 })).toBeUndefined()
      const path = buildRoadPath(road.points, road.terrain, undefined, 'circuit')
      expect(path.closed).toBe(true)
      return { controls: controls(), samples: path.points.map(({ x, y }) => ({ x, y })) }
    }
    expect(drawLoop(true)).toEqual(drawLoop(false))
  })

  it.each([true, false])('cancels a stroke on a second finger without writing history (drift=%s)', drift => {
    const { input, state } = roadEditor(1, drift)
    input.pointerDown({ id: 1, x: 40, y: 50 })
    input.pointerMove({ id: 1, x: 100, y: 60 })
    expect(state().points).toHaveLength(2)
    input.pointerDown({ id: 2, x: 160, y: 100 })
    input.pointerUp({ id: 2, x: 160, y: 100 })
    input.pointerUp({ id: 1, x: 100, y: 60 })
    expect(state().points).toEqual([])
    expect(state().history).toEqual([])
  })
})
