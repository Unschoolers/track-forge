import type { AppCommand, AppSnapshot } from '../appState'
import type { Preferences } from '../ports/storage'
import { CAR_IDS, isCarId } from '@/domain/model'
import { createDriftBuilds } from '@/domain/race/driftBuild'
import { createPlayerBuilds, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES } from '@/domain/race/playerStatAllocation'

type Garage = Extract<AppSnapshot['overlay'], { type: 'garage' }>
type Save = Extract<AppCommand, { type: 'save-player-builds' }>

export function allowsDriftTuning(state: AppSnapshot, overlay: Garage): boolean {
  return !!state.driftAvailable && !overlay.stockCup && !overlay.weeklyCup && !overlay.tunedCup &&
    (overlay.returnTo === 'home' || overlay.returnTo === 'race-setup' || overlay.returnTo === 'drift')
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
