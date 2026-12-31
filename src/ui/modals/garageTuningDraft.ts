import type { GarageDriftDraft } from '@/application/appState'
import { CAR_IDS, type CarId } from '@/domain/model'
import {
  createDriftBuilds, DEFAULT_DRIFT_BUILD, DEFAULT_DRIFT_BUILDS, DRIFT_ATTRIBUTES, DRIFT_BUDGET, DRIFT_MAX, DRIFT_MIN,
  type DriftAttribute, type DriftBuilds,
} from '@/domain/race/driftBuild'
import {
  createPlayerBuilds, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET, PLAYER_STAT_MAX, PLAYER_STAT_MIN,
  type PlayerAttribute, type PlayerBuilds,
} from '@/domain/race/playerStatAllocation'

export interface DriftTuningOptions {
  readonly initial: GarageDriftDraft['tab']
  readonly saved?: DriftBuilds | undefined
  readonly draft?: GarageDriftDraft | undefined
}

type Save = (builds: PlayerBuilds, car: CarId, driftBuilds?: DriftBuilds) => boolean | undefined

/** One editing session across car changes, Appearance, Shop and both point budgets. */
export class GarageTuningDraft {
  private savedRace: PlayerBuilds
  private savedDrift: DriftBuilds
  private drift: DriftBuilds
  race: PlayerBuilds
  tab: GarageDriftDraft['tab']
  readonly dual: boolean

  constructor(saved?: PlayerBuilds, draft?: PlayerBuilds, options?: DriftTuningOptions) {
    this.savedRace = createPlayerBuilds(saved ?? DEFAULT_PLAYER_BUILDS)
    this.race = draft ? createPlayerBuilds(draft) : this.savedRace
    const driftDraft = options?.draft
    this.savedDrift = options?.saved ?? DEFAULT_DRIFT_BUILDS
    this.drift = driftDraft?.builds ?? this.savedDrift
    this.tab = driftDraft?.tab ?? options?.initial ?? 'race'
    this.dual = !!options
  }

  private driftChanged(car: CarId) {
    return DRIFT_ATTRIBUTES.some(key => this.drift[car][key] !== this.savedDrift[car][key])
  }

  changed = (car: CarId) => this.driftChanged(car) ||
    PLAYER_ATTRIBUTES.some(key => this.race[car][key] !== this.savedRace[car][key])

  remaining = (car: CarId) => this.tab === 'race'
    ? PLAYER_STAT_BUDGET - PLAYER_ATTRIBUTES.reduce((sum, key) => sum + this.race[car][key], 0)
    : DRIFT_BUDGET - DRIFT_ATTRIBUTES.reduce((sum, key) => sum + this.drift[car][key], 0)

  changeRace(car: CarId, key: PlayerAttribute, delta: number) {
    const value = this.race[car][key] + delta
    if (this.tab !== 'race' || value < PLAYER_STAT_MIN || value > PLAYER_STAT_MAX || delta > this.remaining(car)) return
    this.race = { ...this.race, [car]: { ...this.race[car], [key]: value } }
  }

  changeDrift(car: CarId, key: DriftAttribute, delta: number) {
    const value = this.drift[car][key] + delta
    if (this.tab !== 'drift' || value < DRIFT_MIN || value > DRIFT_MAX || delta > this.remaining(car)) return
    this.drift = { ...this.drift, [car]: { ...this.drift[car], [key]: value } }
  }

  reset(car: CarId) {
    if (this.tab === 'drift') this.drift = { ...this.drift, [car]: DEFAULT_DRIFT_BUILD }
    else this.race = { ...this.race, [car]: DEFAULT_PLAYER_BUILDS[car] }
  }

  racePreview(car: CarId) {
    return { car, draft: this.race[car], saved: this.savedRace[car], available: this.remaining(car) }
  }

  driftPreview(car: CarId) {
    return { car, draft: this.drift[car], saved: this.savedDrift[car], available: this.remaining(car) }
  }

  snapshot(): [] | [GarageDriftDraft] {
    return this.dual ? [{ builds: this.drift, tab: this.tab }] : []
  }

  save(car: CarId, commit: Save) {
    const race = createPlayerBuilds(this.race)
    const drift = CAR_IDS.some(id => this.driftChanged(id)) ? createDriftBuilds(this.drift) : undefined
    const result = drift ? commit(race, car, drift) : commit(race, car)
    if (result === false) return false
    this.savedRace = race
    if (drift) this.savedDrift = drift
    return true
  }
}
