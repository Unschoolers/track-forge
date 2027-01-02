import type { CarId, LightingMode, Track } from '@/domain/model'
import { createPartyArena } from '@/domain/party/arena'
import { DEFAULT_HIDE_SECONDS, isHideSeconds, type HideSeconds, type PartyMode, type PartySetup } from '@/domain/party/rules'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { DEFAULT_WEATHER, isWeatherId, type WeatherId } from '@/domain/race/weather'
import type { Course } from './nearbyRaceContracts'
import { NearbyCupState } from './nearbyCupState'

const MIN_PARTY_SIZE = 2

/** Parties send just the seed and configuration. The generated layout is immutable for this round. */
export function partyCourse(party: PartySetup, car: CarId): Course {
  return { track: createPartyArena(party.seed, party.players).track, party, car, laps: 1, lighting: 'day' }
}

export function freshPartyCourse(mode: PartyMode, car: CarId, players = MIN_PARTY_SIZE, hideSeconds: HideSeconds = DEFAULT_HIDE_SECONDS): Course {
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0
  const setup = { mode, seed, players }
  return partyCourse(mode === 'hide' ? { ...setup, hideSeconds } : setup, car)
}

/** Configuration is mutable only before round consent. Cup and Party own their next layout. */
export class NearbyCourseSettings {
  course: Course | null = null
  readonly cup = new NearbyCupState()
  private lightingOverride: LightingMode | null = null

  constructor(private readonly canConfigure: () => boolean, private readonly changed: () => void) {}

  reset() {
    this.course = null
    this.cup.reset()
    this.lightingOverride = null
  }

  private configurableLapCount(rematch: boolean): number | null {
    if (!this.course || this.course.track.drift || this.course.party || !this.canConfigure()) return null
    const next = (rematch ? this.cup.next : null) ?? this.course.track
    return next.routeKind === 'point-to-point' ? null : this.cup.total ? this.cup.laps : this.course.laps
  }

  private lighting(rematch: boolean) {
    const next = rematch ? this.cup.next : undefined
    return this.lightingOverride ?? next?.lighting ?? this.course?.lighting ?? null
  }

  snapshot(rematch: boolean) {
    const { track, weather, hostCar, laps, party } = this.course ?? {}
    return {
      lighting: this.lighting(rematch),
      weather: weather ?? DEFAULT_WEATHER,
      hostCar: hostCar ?? null,
      laps: laps ?? null, drift: track?.drift, routeKind: track?.routeKind,
      configurableLaps: this.configurableLapCount(rematch),
      ...(party ? { party } : {}),
    }
  }

  select(track: Track): void {
    if (!this.course) return
    this.course = {
      ...this.course, track, lighting: this.lightingOverride ?? track.lighting,
      laps: track.drift?.laps ?? (track.routeKind === 'point-to-point' ? 1 : this.course.laps),
    }
    this.changed()
  }

  prepare(rematch: boolean, players: number): Course | null {
    if (!this.course) return null
    if (this.course.party) {
      const { mode, hideSeconds } = this.course.party
      const fresh = freshPartyCourse(mode, this.course.car, players, hideSeconds)
      this.course = { ...this.course, ...fresh, lighting: this.course.lighting }
    }
    if (rematch && this.cup.total > 0) {
      const next = this.cup.next
      if (!next) return null
      this.cup.index++
      this.course = { ...this.course, track: next, lighting: this.lightingOverride ?? next.lighting,
        laps: next.routeKind === 'point-to-point' ? 1 : this.cup.laps }
    }
    return this.course
  }

  private configure(course: Course): boolean {
    this.course = course
    this.changed()
    return true
  }

  setLaps(laps: number, rematch: boolean): boolean {
    if (!this.course || !isRaceLapCount(laps) || this.configurableLapCount(rematch) === null) return false
    if (this.cup.total) this.cup.laps = laps
    return this.configure({ ...this.course, laps: this.course.track.routeKind === 'point-to-point' ? 1 : laps })
  }

  setHideSeconds(hideSeconds: number): boolean {
    const party = this.course?.party
    if (!this.course || party?.mode !== 'hide' || !this.canConfigure() || !isHideSeconds(hideSeconds)) return false
    return this.configure({ ...this.course, party: { ...party, hideSeconds } })
  }

  setLighting(lighting: LightingMode): boolean {
    if (!this.course || !this.canConfigure() || (lighting !== 'day' && lighting !== 'night')) return false
    this.lightingOverride = lighting
    return this.configure({ ...this.course, lighting })
  }

  setWeather(weather: WeatherId): boolean {
    if (!this.course || !this.canConfigure() || !isWeatherId(weather)) return false
    return this.configure({ ...this.course, weather })
  }

  setMatchHostCar(enabled: boolean): boolean {
    if (!this.course || !this.canConfigure()) return false
    const { hostCar, ...course } = this.course
    return this.configure(enabled ? { ...course, hostCar: course.car } : course)
  }
}
