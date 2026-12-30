import { describe, expect, it } from 'vitest'
import type { Preferences } from '@/application/ports/storage'
import { ObjectiveDraft, PlaygroundWorkshop } from '@/application/playground/workshop'
import { preparePlayground } from '@/application/playground/prepare'
import { isPlaygroundRules, objectivePoints, starterLevel } from '@/domain/playground/levels'
import { stepRaceTick } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { type PlaygroundLevel, TARGET_RADIUS } from '@/domain/playground/model'
import { asTrackId, normalizeRouteKind } from '@/domain/model'

const preferences: Pick<Preferences, 'car' | 'difficulty' | 'playerBuilds'> = {
  car: 'blue', difficulty: 'normal',
}
const random = { next: () => 0.5 }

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

  it('provides a temporary starting strip on a blank Coin Rush draft and removes it when the author draws a road', () => {
    const workshop = new PlaygroundWorkshop()
    const { track } = starterLevel('coin-rush', 'grass')
    const blank = { ...track, points: [], recoveryCheckpoints: [] }
    const geometry = new TrackGeometryService()
    workshop.open(blank, geometry)
    workshop.kind = 'coin-rush'
    workshop.source = 'draft'
    const draft = workshop.open(blank, geometry)
    draft.place({ x: 104, y: 120 }, 5)
    expect(preparePlayground(draft.level, preferences, geometry)).toHaveProperty('track')
    expect(blank.points).toHaveLength(0)
    const edited = workshop.open(track, geometry)
    expect(edited.level.track).toBe(track)
    expect(objectivePoints(edited.level.rules)).toEqual([{ x: 104, y: 120 }])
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
    const draft = new ObjectiveDraft({ ...level, rules })
    draft.place({ x: 30, y: 40 }, 5)
    expect(draft.level.rules.seconds).toBe(95)
    draft.history(false)
    expect(draft.level.rules).toEqual(rules)
    draft.history(true)
    expect(draft.level.rules.seconds).toBe(95)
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
