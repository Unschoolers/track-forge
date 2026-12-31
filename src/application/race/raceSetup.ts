import { friendChallengeSetup } from './friendChallengeSetup'
import { DEFAULT_WEATHER, type WeatherId } from '@/domain/race/weather'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import type { Preferences } from '@/application/ports/storage'
import type { AppSnapshot } from '@/application/appState'
import { isRaceTestDrive, type RaceSetup, type RaceSessionSnapshot } from './raceSessionTypes'
import { randomGridPositions } from '@/domain/race/startGrid'
import { DRIFT_BOOST_V1_RULES } from '@/domain/race/driftBoost'
import type { LightingMode, Track } from '@/domain/model'
import { BOOST_PRACTICE_AVAILABLE } from '@/application/race/boostPracticeConfig'
import { isRaceLapCount } from '@/domain/race/raceLaps'

/** Limit temporary editor and rematch choices to the setup for their original course. */
export function raceAgainPreferences(state: AppSnapshot): Preferences {
  const selection = state.raceAgainSelection
  return state.overlay.type === 'race-setup' && selection && selection.trackId === state.currentTrack?.id
    ? { ...state.preferences, ...selection.choices } : state.preferences
}

export function raceAgainSelection(track: Track, setup: RaceSetup): NonNullable<AppSnapshot['raceAgainSelection']> {
  const mode = setup.mode
  const raceMode = mode === 'ghost' || mode === 'time-trial' || mode === 'boost-practice' ? mode : 'normal'
  return {
    trackId: track.id,
    choices: { car: setup.car, difficulty: setup.difficulty, raceMode, ...(isRaceLapCount(setup.laps) ? { raceLaps: setup.laps } : {}) },
    ...(setup.ghostOpponent ? { ghostOpponent: setup.ghostOpponent } : {}),
  }
}

export function updateRaceAgainSelection(
  selection: NonNullable<AppSnapshot['raceAgainSelection']>,
  choices: NonNullable<AppSnapshot['raceAgainSelection']>['choices'],
  opponent?: 'personal' | 'creator',
): NonNullable<AppSnapshot['raceAgainSelection']> {
  const { ghostOpponent, ...previous } = selection
  const sameGhost = choices.car === selection.choices.car && choices.raceLaps === selection.choices.raceLaps &&
    choices.raceMode === selection.choices.raceMode
  const nextOpponent = opponent ?? (sameGhost ? ghostOpponent : undefined)
  return { ...previous, choices, ...(nextOpponent ? { ghostOpponent: nextOpponent } : {}) }
}

export function garageTrialAvailable(state: AppSnapshot): boolean {
  const { overlay } = state
  return state.mode === 'home' && overlay.type === 'garage' &&
    (overlay.returnTo === 'home' || overlay.returnTo === 'race-setup') &&
    !overlay.weeklyCup && overlay.raceSetupReturn?.type !== 'inbox' && !state.currentTrack?.inboxChallengeOrigin &&
    !state.cup && !state.cupPractice && !state.rankedRun
}

export function skinTrialAvailable(state: AppSnapshot): boolean {
  return state.cupPracticeAllowed === true && garageTrialAvailable(state)
}

/** New quick races use a fresh grid. Retrying a race keeps its recorded grid. */
export function withFreshStartGrid(setup: RaceSetup, random: () => number): RaceSetup {
  return setup.mode === undefined || setup.mode === 'normal'
    ? { ...setup, gridPositions: randomGridPositions(4, random) }
    : setup
}

/** The single source for quick-race setup rules, independent of UI state. */
export function raceSetupFromPreferences(
  track: Track,
  preferences: Preferences,
  lighting: LightingMode,
  random: () => number,
  weather: WeatherId = DEFAULT_WEATHER,
): RaceSetup {
  const locked = friendChallengeSetup(track)
  if (locked) {
    const tuning = playerTuningForBuild(locked.car, preferences.playerBuilds?.[locked.car])
    return { ...locked, ...(tuning ? { playerTuning: tuning } : {}) }
  }
  const open = track.routeKind === 'point-to-point'
  const selectedMode = preferences.raceMode ?? 'normal'
  const preferredMode = selectedMode === 'boost-practice' && !BOOST_PRACTICE_AVAILABLE
    ? 'normal' : selectedMode
  const mode = !open && preferredMode === 'time-trial' ? 'normal' : preferredMode
  const playerTuning = mode !== 'boost-practice' ? playerTuningForBuild(preferences.car, preferences.playerBuilds?.[preferences.car]) : undefined
  return withFreshStartGrid({
    ...(playerTuning ? { playerTuning } : {}),
    car: preferences.car,
    difficulty: preferences.difficulty,
    laps: open ? 1 : preferences.raceLaps ?? 2,
    mode,
    lighting,
    ...(weather !== DEFAULT_WEATHER ? { weather } : {}),
    ...(mode === 'boost-practice' ? { driftBoostRules: DRIFT_BOOST_V1_RULES } : {}),
  }, random)
}

export function personalRematch({ track, setup }: RaceSessionSnapshot) {
  if (!track || !setup || track.inboxChallengeOrigin || setup.weeklyGhost !== undefined ||
      setup.mode === 'nearby' || setup.mode === 'boost-practice' || setup.cupPractice || setup.cupTraining || isRaceTestDrive(setup)) return undefined
  const { ghostOpponent: _previousOpponent, ...settings } = setup
  return { track, setup: { ...settings, mode: 'ghost' as const } }
}

export function allowsSectorPractice(state: AppSnapshot, race: RaceSessionSnapshot): boolean {
  if (state.mode !== 'race' || state.overlay.type !== 'results' || state.cup || state.rankedRun || state.cupPractice) return false
  return race.result?.outcome === 'finished' && !race.result.practiceOnly && Boolean(personalRematch(race))
}

/** Only completed ordinary solo sessions can enter the post-race tuning loop. */
export function garageRematchAvailable(race: RaceSessionSnapshot | undefined): boolean {
  return Boolean(race?.track && race.setup && race.result && !race.setup.cupTraining && !race.result.practiceOnly &&
    race.setup.mode !== 'nearby' && race.setup.mode !== 'boost-practice')
}

/** Swapping cannot change the identity of a locked ghost, cup or ranked run. */
export function carSwapAvailable(race: RaceSessionSnapshot): boolean {
  return garageRematchAvailable(race) && Boolean(race.track && race.setup &&
    !friendChallengeSetup(race.track) && !race.track.inboxChallengeOrigin &&
    race.setup.weeklyGhost === undefined &&
    (race.setup.mode === undefined || race.setup.mode === 'normal' || race.setup.mode === 'time-trial'))
}

/** Solo retries include friend ghosts: their race conditions stay frozen while the local build can change. */
export function garagePauseAvailable(race: RaceSessionSnapshot): boolean {
  return Boolean(race.track && race.setup && !race.result && !race.setup.cupPractice && !race.setup.cupTraining && !isRaceTestDrive(race.setup) &&
    race.setup.weeklyGhost === undefined && race.setup.mode !== 'nearby' && race.setup.mode !== 'boost-practice')
}

/** Retry the exact same event, replacing only the player's tuning. Factory resets remove the old override. */
export function retuneRaceSetup(setup: RaceSetup, preferences: Preferences): RaceSetup {
  const next = { ...setup }
  delete next.playerTuning
  const tuning = playerTuningForBuild(setup.car, preferences.playerBuilds?.[setup.car])
  return tuning ? { ...next, playerTuning: tuning } : next
}
