import { AppNavigation } from '@/application/appNavigation'
import type { AppSnapshot } from '@/application/appState'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, PLAYER_TUNING_REVISION } from '@/domain/race/playerTuning'
import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { Preferences } from '@/application/ports/storage'
import { raceAgainSelection, raceSetupFromPreferences, retuneRaceSetup, updateRaceAgainSelection, withFreshStartGrid } from '@/application/race/raceSetup'

const track = createStarterTrack(asTrackId('race-setup'), 1)
const prefs: Preferences = {
  car: 'green', difficulty: 'hard', raceLaps: 3,
  raceMode: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
}

describe('race setup policies', () => {
  it('drops a private challenge copy when canceling Race Again', () => {
    const challenge = { ...track, inboxChallengeOrigin: { id: 'message', owner: 'driver' } }
    const draft = raceAgainSelection(challenge, { car: 'green', difficulty: 'hard', laps: 3, mode: 'ghost' })
    let state = { mode: 'home', overlay: { type: 'race-setup' }, currentTrack: challenge, raceAgainSelection: draft } as AppSnapshot
    const navigation = new AppNavigation({
      snapshot: () => state, update: (next: AppSnapshot) => { state = next },
      library: { select: () => track }, nearbyFlow: { closeNearbyOverlay: () => false },
      race: { resolveLastRace: () => ({ track }) },
    } as unknown as ConstructorParameters<typeof AppNavigation>[0])
    navigation.dispatch({ type: 'close-overlay' })
    expect(state.currentTrack).toBe(track)
    expect(state.overlay.type).toBe('none')
    expect(state.raceAgainSelection).toBeUndefined()
  })

  it('clears creator intent when the car, laps or mode changes', () => {
    const selection = raceAgainSelection(track, { car: 'green', difficulty: 'hard', laps: 3, mode: 'ghost', ghostOpponent: 'creator' })
    expect(updateRaceAgainSelection(selection, { ...selection.choices, difficulty: 'normal' }).ghostOpponent).toBe('creator')
    for (const choices of [
      { ...selection.choices, car: 'red' as const },
      { ...selection.choices, raceLaps: 4 as const },
      { ...selection.choices, raceMode: 'normal' as const },
    ]) expect(updateRaceAgainSelection(selection, choices).ghostOpponent).toBeUndefined()
    expect(updateRaceAgainSelection(selection, { ...selection.choices, raceLaps: 4 }, 'creator').ghostOpponent).toBe('creator')
  })
  it('changes only the actual race car tuning and removes a stale override after a factory reset', () => {
    const original = raceSetupFromPreferences(track, prefs, 'night', () => 0, 'snowstorm')
    const builds = { ...DEFAULT_PLAYER_BUILDS, green: { ...DEFAULT_PLAYER_BUILDS.green, speed: 6, braking: 4 } }
    const tuned = retuneRaceSetup(original, { ...prefs, car: 'red', playerBuilds: builds })
    expect(tuned).toEqual({ ...original, playerTuning: createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: builds.green }) })
    expect(retuneRaceSetup(tuned, { ...prefs, playerBuilds: DEFAULT_PLAYER_BUILDS })).toEqual(original)
  })

  it('replaces the previous build with the swapped car build without changing race conditions', () => {
    const original = raceSetupFromPreferences(track, prefs, 'night', () => 0, 'snowstorm')
    const builds = { ...DEFAULT_PLAYER_BUILDS, green: { ...DEFAULT_PLAYER_BUILDS.green, speed: 6, braking: 4 } }
    const tuned = retuneRaceSetup(original, { ...prefs, playerBuilds: builds })
    expect(tuned.playerTuning).toBeDefined()
    expect(retuneRaceSetup({ ...tuned, car: 'red' }, { ...prefs, playerBuilds: builds })).toEqual({ ...original, car: 'red' })
  })

  it('applies a changed allocation to ranked solo modes and snapshots the selected car', () => {
    const builds = { ...DEFAULT_PLAYER_BUILDS, green: { ...DEFAULT_PLAYER_BUILDS.green, speed: 6, braking: 4 } }
    const changed = { ...prefs, playerBuilds: builds }
    const normal = raceSetupFromPreferences(track, changed, 'day', () => 0)
    expect(normal.playerTuning).toEqual(createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: builds.green }))
    expect(raceSetupFromPreferences(track, { ...changed, car: 'red' }, 'day', () => 0).playerTuning).toBeUndefined()
    expect(raceSetupFromPreferences(track, { ...changed, raceMode: 'ghost' }, 'day', () => 0).playerTuning).toEqual(normal.playerTuning)
    expect(raceSetupFromPreferences(track, { ...changed, raceMode: 'boost-practice' }, 'day', () => 0).playerTuning).toBeUndefined()
  })

  it('keeps user car, laps and lighting while randomizing a normal circuit grid', () => {
    const setup = raceSetupFromPreferences(track, prefs, 'night', () => 0)
    expect(setup).toEqual({
      car: 'green', difficulty: 'hard', laps: 3, mode: 'normal', lighting: 'night', gridPositions: [1, 2, 3, 0],
    })
    expect(prefs.raceLaps).toBe(3)
  })

  it('uses ten laps for circuit races and keeps open routes single-run', () => {
    for (const raceMode of ['normal', 'ghost', 'boost-practice'] as const) {
      const preferences = { ...prefs, raceLaps: 10 as const, raceMode }
      expect(raceSetupFromPreferences(track, preferences, 'day', () => 0).laps).toBe(10)
      expect(raceSetupFromPreferences({ ...track, routeKind: 'point-to-point' }, preferences, 'day', () => 0).laps).toBe(1)
    }
  })

  it('snapshots storm weather independently of day/night and retains it on retry', () => {
    const setup = raceSetupFromPreferences(track, prefs, 'night', () => 0, 'thunderstorm')
    expect(setup).toMatchObject({ lighting: 'night', weather: 'thunderstorm' })
    expect(withFreshStartGrid(setup, () => 0).weather).toBe('thunderstorm')
    const snow = raceSetupFromPreferences(track, prefs, 'day', () => 0, 'snowstorm')
    expect(snow).toMatchObject({ lighting: 'day', weather: 'snowstorm' })
    expect(withFreshStartGrid(snow, () => 0).weather).toBe('snowstorm')
    expect(raceSetupFromPreferences(track, prefs, 'day', () => 0).weather).toBeUndefined()
  })

  it('converts unsupported circuit Time Trial into a normal race with a shuffled grid', () => {
    expect(raceSetupFromPreferences(track, { ...prefs, raceMode: 'time-trial' }, 'day', () => 0).mode).toBe('normal')
    expect(raceSetupFromPreferences(track, { ...prefs, raceMode: 'time-trial' }, 'day', () => 0).gridPositions)
      .toEqual([1, 2, 3, 0])
  })

  it('forces point-to-point to one lap and preserves Time Trial without consuming randomness', () => {
    const pointToPoint = { ...track, routeKind: 'point-to-point' as const }
    const setup = raceSetupFromPreferences(pointToPoint,
      { ...prefs, raceMode: 'time-trial' }, 'day',
      () => { throw new Error('Time trial should not request a grid') })
    expect(setup).toMatchObject({ laps: 1, mode: 'time-trial', lighting: 'day' })
    expect(setup.gridPositions).toBeUndefined()
  })

  it('freezes Boost Practice rules while retaining solo setup on any route', () => {
    const setup = raceSetupFromPreferences(track, { ...prefs, raceMode: 'boost-practice' }, 'night', () => {
      throw new Error('Solo practice should not request an AI grid')
    })
    expect(setup).toMatchObject({
      mode: 'boost-practice', lighting: 'night',
      driftBoostRules: { revision: 'drift-boost-v1.1', enabled: true },
    })
    expect(setup.gridPositions).toBeUndefined()
    const open = raceSetupFromPreferences({ ...track, routeKind: 'point-to-point' },
      { ...prefs, raceMode: 'boost-practice' }, 'day', () => { throw new Error('Solo practice should not request a grid') })
    expect(open).toMatchObject({ laps: 1, mode: 'boost-practice', driftBoostRules: setup.driftBoostRules })
  })

  it('retains ghost and nearby setups, but renews a normal replay grid without modifying saved setup', () => {
    const saved = { car: 'red' as const, difficulty: 'normal' as const, laps: 2,
      mode: 'normal' as const, gridPositions: [0, 1, 2, 3] }
    expect(withFreshStartGrid(saved, () => 0).gridPositions).toEqual([1, 2, 3, 0])
    expect(saved.gridPositions).toEqual([0, 1, 2, 3])
    const neverRandom = () => { throw new Error('Non-normal races should retain their setup') }
    expect(withFreshStartGrid({ ...saved, mode: 'ghost' }, neverRandom)).toEqual({ ...saved, mode: 'ghost' })
    expect(withFreshStartGrid({ ...saved, mode: 'nearby' }, neverRandom)).toEqual({ ...saved, mode: 'nearby' })
  })

  it('treats legacy replay setups without a mode as normal races', () => {
    const saved = { car: 'blue' as const, difficulty: 'easy' as const, laps: 2 }
    expect(withFreshStartGrid(saved, () => 0).gridPositions).toEqual([1, 2, 3, 0])
  })
})

it('locks private friend challenge settings without locking the selected car garage build', () => {
  const challenged = { ...track, inboxChallengeOrigin: { id: 'message', owner: 'friend' },
    creatorChallenge: { car: 'green' as const, laps: 2 as const, time: 1, frames: [],
      conditions: { difficulty: 'easy' as const, lighting: 'night' as const, weather: 'snowstorm' as const } } }
  const builds = { ...DEFAULT_PLAYER_BUILDS, green: { ...DEFAULT_PLAYER_BUILDS.green, speed: 6, braking: 4 } }
  const actual = raceSetupFromPreferences(challenged, { ...prefs, car: 'red', playerBuilds: builds }, 'day', () => 0, 'clear')
  expect(actual).toEqual({ car: 'green', laps: 2, mode: 'ghost', difficulty: 'easy', lighting: 'night', weather: 'snowstorm',
    playerTuning: createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: builds.green }) })
  expect(retuneRaceSetup(actual, { ...prefs, playerBuilds: DEFAULT_PLAYER_BUILDS })).toEqual({
    car: 'green', laps: 2, mode: 'ghost', difficulty: 'easy', lighting: 'night', weather: 'snowstorm',
  })
})
