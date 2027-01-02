import type { AppCommand, AppSnapshot } from '../appState'
import type { Preferences } from '../ports/storage'
import { CAR_IDS, isCarId } from '@/domain/model'
import { createDriftBuilds } from '@/domain/race/driftBuild'
import { createPlayerBuilds, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES } from '@/domain/race/playerStatAllocation'

type Garage = Extract<AppSnapshot['overlay'], { type: 'garage' }>
type Save = Extract<AppCommand, { type: 'save-player-builds' }>

const INITIAL_DISCIPLINE = {
  home: 'race', 'race-setup': 'race', arcade: 'race', drift: 'drift', nearby: 'race',
  cup: undefined, pause: undefined, results: undefined,
} as const satisfies Record<Garage['returnTo'], 'race' | 'drift' | undefined>

/** Both the editor and its save command use the same discipline policy. */
export function garageDiscipline(state: AppSnapshot, overlay: Garage): 'race' | 'drift' | undefined {
  if (!state.driftAvailable || overlay.stockCup || overlay.weeklyCup || overlay.tunedCup) return undefined
  return overlay.returnTo === 'nearby' && overlay.nearbyDrift ? 'drift' : INITIAL_DISCIPLINE[overlay.returnTo]
}

/** Validate both allocations before making one preferences write. An untouched map stays absent. */
export function garagePreferences(saved: Preferences, command: Save, fixedCar: boolean): Preferences {
  const { builds, car } = command
  if (!isCarId(car)) throw new TypeError('Unknown garage car')
  const previous = saved.playerBuilds ?? DEFAULT_PLAYER_BUILDS
  const playerBuilds = createPlayerBuilds(fixedCar ? { ...previous, [car]: builds[car] } : builds)
  if (!command.driftBuilds) return { ...saved, playerBuilds }
  const driftBuilds = createDriftBuilds(command.driftBuilds)
  const raceEdited = CAR_IDS.some(id => PLAYER_ATTRIBUTES.some(key => playerBuilds[id][key] !== previous[id][key]))
  return { ...saved, ...(raceEdited ? { playerBuilds } : {}), driftBuilds }
}
