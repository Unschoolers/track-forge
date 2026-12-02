import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CupStore } from '@/application/ports/storage'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { Track } from '@/domain/model'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { validateTrack } from '@/domain/track/trackValidation'
import { isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { DEFAULT_CUP_TRACK_IDS, CURATED_CUP_TRACK_IDS, cupTrackIds, cupRoundCount, validCupLineup, cupStandings, createCup, createWeeklyCup, advanceCup, cupGridPositions, moveCupTrack, removeCupTrack, type CircuitCup, type CupProgress } from '@/application/race/circuitCup'

type CupCommand = Extract<AppCommand, { type: 'open-cup' | 'cup-add-track' | 'cup-load-curated' | 'cup-load-classic' | 'cup-remove-track' | 'cup-move-track' | 'start-cup' | 'start-weekly-cup' | 'host-nearby-cup' | 'resume-cup' | 'next-cup-race' }>

interface CupFlowDependencies {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly tracks: () => readonly Track[]
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly goHome: () => void
  readonly cupStore: CupStore | undefined
  readonly nearby: NearbyRace | undefined
  readonly raceSession: Pick<RaceSessionPort, 'start'>
  readonly geometry: TrackGeometryService
  readonly rewardOwner?: () => string | undefined
  readonly queueWeeklyReward?: (cup: CircuitCup) => void
}

/** Owns Cup commands, lineup validation, round launch and persistence.
 * AppController remains the sole publisher of the application snapshot.
 */
export class CupFlow {
  private preCupTrack: Track | null = null

  constructor(private readonly dependencies: CupFlowDependencies) {}

  get previousTrack(): Track | null { return this.preCupTrack }

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private update(state: AppSnapshot): void { this.dependencies.update(state) }

  dispatch(command: CupCommand): void {
    switch (command.type) {
      case 'open-cup':
        if (this.state.mode === 'home' &&
            (this.state.overlay.type === 'none' ||
              (this.state.overlay.type === 'nearby' && this.dependencies.nearby?.snapshot().phase === 'idle'))) {
          this.update({ ...this.state, overlay: { type: 'cup',
            ...(this.state.overlay.type === 'nearby' ? { returnTo: 'nearby' as const } : {}) }, notice: null })
        }
        break
      case 'cup-add-track':
        if (this.state.overlay.type === 'cup' &&
            (this.state.cupProgress?.lineup?.length ?? DEFAULT_CUP_TRACK_IDS.length) < 12) {
          this.update({ ...this.state, overlay: { type: 'track-library', purpose: 'cup',
            ...(this.state.overlay.returnTo ? { cupReturnTo: this.state.overlay.returnTo } : {}) }, ...this.dependencies.librarySnapshot(), notice: null })
        }
        break
      case 'cup-load-curated':
      case 'cup-load-classic': {
        const lineup = command.type === 'cup-load-classic' ? DEFAULT_CUP_TRACK_IDS : CURATED_CUP_TRACK_IDS
        if (this.state.overlay.type === 'cup' && lineup.every(id => this.cupTrack(id))) {
          this.setCupLineup(lineup)
        } else if (this.state.overlay.type === 'cup') {
          this.update({ ...this.state, notice: 'The official Cup course is unavailable.' })
        }
        break
      }
      case 'cup-remove-track': {
        if (this.state.overlay.type !== 'cup') break
        const lineup = removeCupTrack(this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS, command.index)
        if (lineup) this.setCupLineup(lineup)
        break
      }
      case 'cup-move-track': {
        if (this.state.overlay.type !== 'cup') break
        const lineup = moveCupTrack(this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS, command.index, command.direction)
        if (lineup) this.setCupLineup(lineup)
        break
      }
      case 'start-cup': {
        if (this.state.overlay.type !== 'cup' || !this.preserveReward(this.state.cupProgress?.checkpoint)) break
        const ids = this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS
        if (!this.validateCupTracks(ids)) break
        this.preCupTrack = this.state.currentTrack
        this.launchCupRace(createCup(this.state.preferences.car, this.state.preferences.difficulty, ids))
        break
      }
      case 'start-weekly-cup': {
        if (this.state.overlay.type !== 'cup' || !this.preserveReward(this.state.cupProgress?.checkpoint)) break
        if (!isWeeklyCupId(command.week) || command.week !== weeklyCupId(Date.now())) {
          this.update({ ...this.state, notice: 'The weekly championship changed. Reopen Cup to start this week.' })
          break
        }
        const weekly = weeklyCup(command.week)
        if (!this.validateCupTracks(weekly.trackIds)) break
        this.preCupTrack = this.state.currentTrack
        this.launchCupRace(createWeeklyCup(this.state.preferences.car, this.state.preferences.difficulty, command.week, this.dependencies.rewardOwner?.()))
        break
      }
      case 'host-nearby-cup': {
        const nearby = this.dependencies.nearby
        if (this.state.overlay.type !== 'cup' || !nearby || nearby.snapshot().phase !== 'idle') break
        const ids = this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS
        if (!this.validateCupTracks(ids)) break
        const tracks = ids.map(id => this.cupTrack(id)).filter((track): track is Track => !!track)
        nearby.hostCup(tracks, this.state.preferences.car, this.state.preferences.raceLaps ?? 2)
        this.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
        break
      }
      case 'resume-cup': {
        const cup = this.state.cupProgress?.checkpoint
        if (!cup) break
        this.preCupTrack = this.state.currentTrack
        if (!this.validateCupTracks(cupTrackIds(cup))) break
        if (cup.rounds.length > cup.index && cup.index === cupRoundCount(cup) - 1) {
          this.update({ ...this.state, cup, overlay: { type: 'cup-final' } })
        } else {
          this.launchCupRace(cup.rounds.length > cup.index ? advanceCup(cup) : cup)
        }
        break
      }
      case 'next-cup-race':
        if (this.state.cup && (this.state.overlay.type === 'results' || this.state.overlay.type === 'cup-final')) {
          if (this.state.cup.index === cupRoundCount(this.state.cup) - 1) {
            if (!this.preserveReward(this.state.cup)) break
            const placement = cupStandings(this.state.cup).findIndex((driver) => driver.id === 'player') + 1
            const previous = this.state.cupProgress?.bestPlacement ?? null
            const progress = { checkpoint: null, bestPlacement: placement > 0 ? Math.min(previous ?? placement, placement) : previous, lineup: this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS }
            const notice = this.saveCupProgress(progress)
            this.dependencies.goHome()
            this.update({ ...this.state, cupProgress: progress, notice })
          } else {
            this.launchCupRace(advanceCup(this.state.cup))
          }
        }
        break
    }
  }

  private rewardError(cup: CircuitCup | null | undefined): string | null {
    if (!cup) return null
    try { this.dependencies.queueWeeklyReward?.(cup); return null }
    catch (error) { return error instanceof Error ? error.message : 'Could not preserve the weekly reward.' }
  }

  private preserveReward(cup: CircuitCup | null | undefined): boolean {
    const notice = this.rewardError(cup)
    if (!notice) return true
    this.update({ ...this.state, notice })
    return false
  }

  private saveCupProgress(progress: CupProgress): string | null {
    return this.dependencies.cupStore?.save(progress) === false
      ? 'Cup progress could not be saved on this device.'
      : null
  }

  persistCup(checkpoint: CircuitCup): { progress: CupProgress; notice: string | null } {
    const progress = { checkpoint, bestPlacement: this.state.cupProgress?.bestPlacement ?? null,
      lineup: this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS }
    const rewardError = this.rewardError(checkpoint)
    const saveError = this.saveCupProgress(progress)
    return { progress, notice: rewardError ?? saveError }
  }

  setCupLineup(lineup: readonly string[]): void {
    const progress: CupProgress = { ...this.state.cupProgress, checkpoint: this.state.cupProgress?.checkpoint ?? null,
      bestPlacement: this.state.cupProgress?.bestPlacement ?? null, lineup }
    const notice = this.saveCupProgress(progress)
    this.update({ ...this.state, cupProgress: progress, notice })
  }

  private cupTrack(id: string): Track | undefined {
    return OFFICIAL_COURSES.find(({ track }) => track.id === id)?.track ??
      this.dependencies.tracks().find(track => track.id === id)
  }

  private validateCupTracks(ids: readonly string[]): boolean {
    if (!validCupLineup(ids) || !ids.length || !ids.every(id => {
      const track = this.cupTrack(id)
      return track && validateTrack(track, this.dependencies.geometry.get(track).path.totalLength).ready
    })) {
      this.update({ ...this.state, notice: 'A Cup track is missing or not race-ready. Edit your lineup.' })
      return false
    }
    return true
  }

  private launchCupRace(cup: CircuitCup): void {
    const id = cupTrackIds(cup)[cup.index]
    const track = id && this.cupTrack(id)
    if (!track) {
      this.update({ ...this.state, notice: 'The next Cup track is unavailable.' })
      return
    }
    this.dependencies.raceSession.start(track, {
      car: cup.car,
      difficulty: cup.difficulty,
      laps: 1,

      mode: 'normal',
      gridPositions: cupGridPositions(cup),
    })
    const { progress, notice } = this.persistCup(cup)
    this.update({ ...this.state, cup, cupProgress: progress, currentTrack: track, mode: 'race', paused: false, overlay: { type: 'none' }, notice })
  }
}
