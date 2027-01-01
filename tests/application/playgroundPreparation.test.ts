import { describe, expect, it } from 'vitest'
import type { Preferences } from '@/application/ports/storage'
import { playableCourse, preparePlayground } from '@/application/playground/prepare'
import { isPlaygroundRules, objectivePoints, starterLevel } from '@/domain/playground/levels'
import { editObject } from '@/domain/editor/arcadeObjectives'
import { createEditorState, reduceEditor, type EditorState } from '@/domain/editor/editorState'
import { stepRaceTick } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { type PlaygroundLevel, TARGET_RADIUS } from '@/domain/playground/model'
import { asTrackId, normalizeRouteKind } from '@/domain/model'

const preferences: Pick<Preferences, 'car' | 'difficulty' | 'playerBuilds'> = {
  car: 'blue', difficulty: 'normal',
}
const random = { next: () => 0.5 }

function editorFor(level: PlaygroundLevel): EditorState {
  return { ...createEditorState(level.track.points, level.track.trees, level.track.start, level.track.terrain, level.track),
    objectives: level.rules }
}

describe('Playground preparation', () => {
  it.each(['time-bomb', 'coin-rush', 'precision-jump'] as const)('prepares %s with a playable transient drive', kind => {
    const level = starterLevel(kind, 'grass')
    const result = preparePlayground(level, preferences, new TrackGeometryService())
    expect(result).toHaveProperty('track')
    if ('error' in result) throw new Error(result.error)
    expect(result.track.routeKind).toBe('point-to-point')
    expect(result.setup).toMatchObject({ car: 'blue', difficulty: 'normal', laps: 1, mode: 'time-trial' })
    expect(result.track.id).toBe(asTrackId(`playground-${kind}`))
  })

  it('rejects a Time Bomb without authored usable checkpoints instead of accepting preview gates', () => {
    const level = starterLevel('time-bomb', 'grass')
    const missing: PlaygroundLevel = { ...level, track: { ...level.track, recoveryCheckpoints: [] } }
    expect(preparePlayground(missing, preferences, new TrackGeometryService())).toHaveProperty('error')
  })

  it('keeps the Time Bomb sprint gentle and provides multiple authored gates', () => {
    const level = starterLevel('time-bomb', 'grass')
    expect(level.track.points.some(point => point.y > 0)).toBe(true)
    const prepared = preparePlayground(level, preferences, new TrackGeometryService())
    if ('error' in prepared) throw new Error(prepared.error)
    const race = createRace({ path: new TrackGeometryService().get(prepared.track).path,
      routeKind: normalizeRouteKind(prepared.track.routeKind), recoveryCheckpoints: prepared.track.recoveryCheckpoints,
      playerCar: 'blue', difficulty: 'normal', laps: 1 })
    expect(race.timingGates?.length).toBeGreaterThanOrEqual(2)
  })

  it('uses a temporary Coin Rush strip for play only and omits it after the author draws a road', () => {
    const { track } = starterLevel('coin-rush', 'grass')
    const blank = { ...track, points: [], recoveryCheckpoints: [] }
    const geometry = new TrackGeometryService()
    const initialRules = { kind: 'coin-rush', coins: [] } as const
    const editor = editorFor({ track: blank, rules: initialRules })
    const rules = editObject(initialRules, -1, { x: 104, y: 120 })
    const updated = reduceEditor(editor, { type: 'set-objectives', rules })
    const temporary = playableCourse(blank, 'coin-rush')
    expect(temporary.points.length).toBeGreaterThan(0)
    const prepared = preparePlayground({ track: blank, rules: updated.objectives ?? rules }, preferences, geometry)
    expect(prepared).toHaveProperty('track')
    if ('error' in prepared) throw new Error(prepared.error)
    expect(prepared.track.points.length).toBeGreaterThan(0)
    expect(blank.points).toHaveLength(0)
    expect(temporary).not.toBe(blank)
    expect(playableCourse(track, 'coin-rush')).toBe(track)
    expect(objectivePoints(updated.objectives ?? rules)).toEqual([{ x: 104, y: 120 }])
  })

  it('rejects a coin placed in water', () => {
    const level = starterLevel('coin-rush', 'grass')
    const wet: PlaygroundLevel = { ...level, track: { ...level.track, terrain: {
      cellSize: 32, cells: [{ column: 4, row: 4, kind: 'water' }],
    } } }
    expect(preparePlayground(wet, preferences, new TrackGeometryService())).toHaveProperty('error')
  })

  it('does not reject water away from Playground objectives', () => {
    const level = starterLevel('coin-rush', 'grass')
    const wet: PlaygroundLevel = { ...level, track: { ...level.track, terrain: {
      cellSize: 32, cells: [{ column: 10, row: 20, kind: 'water' }],
    } } }
    expect(preparePlayground(wet, preferences, new TrackGeometryService())).toHaveProperty('track')
  })

  it('accepts only bounded, finite, kind-specific rule data', () => {
    expect(isPlaygroundRules({ kind: 'time-bomb', seconds: 5, bonus: 1 })).toBe(true)
    expect(isPlaygroundRules({ kind: 'time-bomb', seconds: 4, bonus: 1 })).toBe(false)
    expect(isPlaygroundRules({ kind: 'coin-rush', coins: [{ x: Number.NaN, y: 0 }] })).toBe(false)
    expect(isPlaygroundRules({ kind: 'coin-rush', coins: Array(2) })).toBe(false)
    expect(isPlaygroundRules({ kind: 'coin-rush', coins: [] })).toBe(false)
    expect(isPlaygroundRules({ kind: 'precision-jump', target: { x: 10_000_001, y: 0 } })).toBe(false)
  })

  it.each(['coin-rush', 'precision-jump'] as const)('checks whole-second %s limits through preparation', kind => {
    const level = starterLevel(kind, 'grass')
    const geometry = new TrackGeometryService()
    for (const seconds of [1, 300]) expect(isPlaygroundRules({ ...level.rules, seconds })).toBe(true)
    for (const seconds of [0, 301, 1.5, Number.NaN]) {
      const rules = { ...level.rules, seconds }
      expect(isPlaygroundRules(rules)).toBe(false)
      expect(preparePlayground({ ...level, rules }, preferences, geometry)).toHaveProperty('error')
    }
  })

  it.each(['coin-rush', 'precision-jump'] as const)('keeps the %s timer when placing or undoing objectives', kind => {
    const level = starterLevel(kind, 'grass')
    const rules = { ...level.rules, seconds: 95 }
    const editor = editorFor({ ...level, rules })
    const placedRules = editObject(rules, -1, { x: 30, y: 40 })
    const placed = reduceEditor(editor, { type: 'set-objectives', rules: placedRules })
    expect(placed.objectives?.seconds).toBe(95)
    const undone = reduceEditor(placed, { type: 'undo' })
    expect(undone.objectives).toEqual(rules)
    const redone = reduceEditor(undone, { type: 'redo' })
    expect(redone.objectives?.seconds).toBe(95)
    expect(objectivePoints(redone.objectives ?? rules)).toContainEqual({ x: 30, y: 40 })
  })

  it('places and undoes a Precision Jump target through editor objective history', () => {
    const level = starterLevel('precision-jump', 'grass')
    const rules = { kind: 'precision-jump', target: { x: 0, y: 0 }, seconds: 95, unplaced: true } as const
    const editor = editorFor({ ...level, rules })
    const placedRules = editObject(rules, -1, { x: 1200, y: -24, scale: 1.25 })
    const placed = reduceEditor(editor, { type: 'set-objectives', rules: placedRules })
    expect(placed.objectives).toEqual({ kind: 'precision-jump', target: { x: 1200, y: -24, scale: 1.25 }, seconds: 95 })
    expect(isPlaygroundRules(placed.objectives)).toBe(true)
    expect(reduceEditor(placed, { type: 'undo' }).objectives).toEqual(rules)
    expect(reduceEditor(placed, { type: 'redo' }).objectives).toEqual(placedRules)
  })

  it('requires a bounded grant for each playable section and a total within the replay limit', () => {
    const { track } = starterLevel('time-bomb', 'grass')
    const geometry = new TrackGeometryService()
    const rules = { kind: 'time-bomb', seconds: 1, bonus: 5, gateSeconds: [1, 2, 296] } as const
    expect(preparePlayground({ track, rules }, preferences, geometry)).not.toHaveProperty('error')
    for (const gateSeconds of [[1, 2, 297], [1, 2], [1, 2, 3.5], [0, 2, 3], [], Array(3)]) {
      expect(preparePlayground({ track, rules: { ...rules, gateSeconds } }, preferences, geometry)).toHaveProperty('error')
    }
  })

  it.each([56, 57, 64])('applies the total fuse limit with %i uniform checkpoint bonuses', count => {
    const { track, rules } = starterLevel('time-bomb', 'grass')
    const recoveryCheckpoints = Array.from({ length: count }, (_, index) => (index + 1) / (count + 1))
    const level = { track: { ...track, recoveryCheckpoints }, rules }
    const result = preparePlayground(level, preferences, new TrackGeometryService())
    if (count === 56) expect(result).toHaveProperty('track')
    else expect(result).toMatchObject({ error: 'Reduce the total time to 300 seconds or less.' })
  })

  it('returns objective positions for each Playground rule', () => {
    expect(objectivePoints({ kind: 'coin-rush', coins: [{ x: 2, y: 3 }] })).toEqual([{ x: 2, y: 3 }])
    expect(objectivePoints({ kind: 'precision-jump', target: { x: 4, y: 5 } })).toEqual([{ x: 4, y: 5 }])
    expect(objectivePoints({ kind: 'time-bomb', seconds: 20, bonus: 5 })).toEqual([])
  })

  it('rejects a precision jump course without a compiled jump lip', () => {
    const level = starterLevel('precision-jump', 'grass')
    const noRamp: PlaygroundLevel = { ...level, track: { ...level.track,
      points: level.track.points.map(({ structure: _structure, ...point }) => point) } }
    expect(preparePlayground(noRamp, preferences, new TrackGeometryService())).toMatchObject({ error: expect.stringContaining('jump ramp') })
  })

  it('starts Coin Rush with road coins and ends with off-road coins', () => {
    const level = starterLevel('coin-rush', 'grass')
    const coins = objectivePoints(level.rules)
    expect(coins.slice(0, 3).every(coin => Math.abs(coin.y - 150) < 30)).toBe(true)
    expect(coins.at(-1)?.y).toBeGreaterThan(200)
  })

  it('places the starter jump target at the actual full-throttle landing', () => {
    const level = starterLevel('precision-jump', 'grass')
    const geometry = new TrackGeometryService()
    const prepared = preparePlayground(level, preferences, geometry)
    if ('error' in prepared) throw new Error(prepared.error)
    const compiled = geometry.get(prepared.track)
    let state = createRace({ path: compiled.path, routeKind: normalizeRouteKind(prepared.track.routeKind),
      recoveryCheckpoints: prepared.track.recoveryCheckpoints, playerCar: 'blue', difficulty: 'normal', laps: 1 })
    state = { ...state, phase: 'running', vehicles: state.vehicles.filter(car => car.player) }
    const player = state.vehicles.find(vehicle => vehicle.player)
    if (!player) throw new Error('Missing player in jump simulation')
    let landing: { x: number; y: number } | undefined
    for (let tick = 1; tick <= 1200 && !landing; tick += 1) {
      const result = stepRaceTick(state, { tick, controls: { [player.id]: { steering: 0, throttle: 1, braking: false } } }, random)
      state = result.state
      landing = result.events.find(event => event.type === 'vehicle-landed' && event.jump && event.vehicleId === player.id)?.type === 'vehicle-landed'
        ? result.state.vehicles.find(vehicle => vehicle.player) : undefined
    }
    expect(landing).toBeDefined()
    if (!landing) throw new Error('Stock blue car did not land on the starter ramp')
    if (level.rules.kind !== 'precision-jump') throw new Error('Missing landing target')
    const distance = Math.hypot(landing.x - level.rules.target.x, landing.y - level.rules.target.y)
    expect(distance).toBeLessThan(TARGET_RADIUS)
  })
})
