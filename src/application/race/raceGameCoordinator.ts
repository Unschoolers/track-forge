import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { restoreLastChallenge } from './restoreLastChallenge'
import { friendChallengeSetup } from './friendChallengeSetup'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Track } from '@/domain/model'
import type { LastRace, LastRaceStore, ScoreEntry, TrackStore } from '@/application/ports/storage'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { RaceSessionPort, RaceSessionSnapshot, RaceSetup } from './raceSession'
import type { CupFlow } from './cupFlow'
import type { RankedGameCoordinator } from './rankedGameCoordinator'
import type { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { questEventForRace } from '@/application/progression/questService'
import { isFeatureLabSkin } from '@/domain/progression/featureLab'
import { VEHICLE_SKIN_FEATURES, type VehiclePreviewSkinId } from '@/domain/progression/vehicleSkins'
import { decodeWeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { createEditorState } from '@/domain/editor/editorState'
import { validateTrack } from '@/domain/track/trackValidation'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import { courseIdentity, timeMedal, promotedTimeMedal } from './raceRecords'
import { recordCupResult, retryCupRace, cupWeeklyResolver, type CircuitCup } from './circuitCup'
import { personalRematch, raceSetupFromPreferences, withFreshStartGrid } from './raceSetup'

interface RaceGameDependencies {
  readonly raceSession: RaceSessionPort
  readonly challengeOwner?: () => string | undefined
  readonly challengeEpoch?: () => number | undefined
  readonly receivedGhosts?: ReceivedChallengeGhostStore
  readonly localSigner?: () => Promise<string>
  readonly isDestroyed?: () => boolean
  readonly lastRaceStore: LastRaceStore | undefined
  readonly trackStore: Pick<TrackStore, 'find'>
  readonly geometry: TrackGeometryService
  readonly ranked: Pick<RankedGameCoordinator, 'cancel' | 'observe'>
  readonly cloud: Pick<CloudGameCoordinator, 'recordQuestActivity' | 'hasFeatureLab'>
  readonly cupFlow: () => Pick<CupFlow, 'persistCup'>
  readonly nearbyActive: () => boolean
  readonly recordNearbyQuestWin: () => boolean
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly now: () => number
  readonly scoresForTracks: (tracks: readonly Track[]) => Readonly<Record<string, readonly ScoreEntry[]>>
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
}

/** Orchestrates solo starts, race lifecycle, last-race persistence and terminal presentation. */
export class RaceGameCoordinator {
  private lastQuestRunId: number | undefined
  private restoringChallenge = false

  constructor(private readonly dependencies: RaceGameDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  handleRaceSnapshot(snapshot: RaceSessionSnapshot): void {
    this.dependencies.ranked.observe(snapshot)
    const result = snapshot.result
    if (!result || this.state.mode !== 'race' || this.state.overlay.type === 'nearby') return
    if (this.isRaceResultAlreadyPresented()) {
      this.updateCupRaceResult(result)
      return
    }
    if (result.featureLab || result.outcome === 'abandoned') {
      this.dependencies.update({ ...this.state, paused: true, newTimeMedal: null, overlay: { type: 'results' } })
      return
    }
    const questEvent = questEventForRace(result, snapshot.setup?.car)
    if (questEvent && (snapshot.runId === undefined || snapshot.runId !== this.lastQuestRunId)) {
      this.lastQuestRunId = snapshot.runId
      this.dependencies.cloud.recordQuestActivity(questEvent)
    }
    if (result.mode === 'nearby') this.dependencies.recordNearbyQuestWin()
    if (result.mode === 'nearby' || result.mode === 'boost-practice') {
      this.dependencies.update({ ...this.state, paused: true, newTimeMedal: null, overlay: { type: 'results' } })
      return
    }
    this.saveFinishedRaceResult(snapshot, result)
  }

  private isRaceResultAlreadyPresented(): boolean {
    return this.state.overlay.type === 'results' ||
      (this.state.overlay.type === 'garage' && this.state.overlay.returnTo === 'results') ||
      (this.state.overlay.type === 'track-share' && this.state.overlay.returnTo.type === 'results')
  }

  private updateCupRaceResult(result: NonNullable<RaceSessionSnapshot['result']>): void {
    if (result.outcome === 'abandoned') return
    const { cup } = this.state
    const { standings } = result
    if (!this.state.cupPublishing && cup?.rounds[cup.index]?.some((driver, index) => driver.id !== standings[index]?.id)) {
      const updated = recordCupResult(retryCupRace(cup), standings, cup.completedAt ?? this.dependencies.now())
      const { progress, notice } = this.dependencies.cupFlow().persistCup(updated)
      this.dependencies.update({ ...this.state, cup: updated, cupProgress: progress, notice })
    }
  }

  private saveFinishedRaceResult(snapshot: RaceSessionSnapshot, result: NonNullable<RaceSessionSnapshot['result']>): void {
    const cup = this.completedRaceCup(snapshot, result)
    const scores = this.dependencies.scoresForTracks(this.state.tracks)
    const track = this.state.currentTrack
    const previousMedal = track ? timeMedal(track, this.state.scoresByTrack[track.id] ?? []) : null
    const earnedMedal = track ? timeMedal(track, scores[track.id] ?? []) : null
    const savedCup = cup ? this.dependencies.cupFlow().persistCup(cup) : null
    this.dependencies.update({
      ...this.state,
      paused: true,
      scoresByTrack: scores,
      newTimeMedal: promotedTimeMedal(previousMedal, earnedMedal),
      cupProgress: savedCup?.progress ?? this.state.cupProgress,
      cup,
      overlay: { type: 'results' },
      notice: savedCup?.notice ?? this.state.notice,
    })
  }

  private completedRaceCup(snapshot: RaceSessionSnapshot, result: NonNullable<RaceSessionSnapshot['result']>): CircuitCup | null {
    const cup = this.state.cup ? recordCupResult(this.state.cup, result.standings, this.dependencies.now()) : null
    if (!cup?.solo || cup.weeklyId === undefined || cup.rounds.length !== cup.index + 1 || !snapshot.track || !snapshot.setup) return cup
    const track = snapshot.track
    const replay = this.dependencies.raceSession.creatorGhostChallenge?.(track, snapshot.setup, true)
    const ghost = decodeWeeklyRoundGhost({ trackId: track.id, revision: track.raceRevision ?? track.updatedAt, replay },
      cup.weeklyId, cup.index, cup.rounds[cup.index]?.find(driver => driver.id === 'player')?.finishTimeMs, cupWeeklyResolver(cup))
    const rounds = [...(cup.roundGhosts ?? Array.from({ length: cup.index }, () => null))].slice(0, cup.index)
    return { ...cup, roundGhosts: [...rounds, ghost ?? null] }
  }

  private repeatSavedRace(): void {
    const saved = this.resolveLastRace()
    if (!saved) {
      this.dependencies.update({ ...this.state, mode: 'home', raceAgainTrackName: undefined, overlay: { type: 'track-library', purpose: 'race' }, ...this.dependencies.librarySnapshot(), notice: 'Last race is no longer available. Choose a track.' })
      return
    }
    if (saved.race.challenge) {
      void this.resumeSavedChallenge(saved)
    } else this.startSavedRace(saved)
  }

  dispatchRaceStart(command: AppCommand): boolean {
    const locked = friendChallengeSetup(this.state.currentTrack)
    switch (command.type) {
      case 'start-race':
        // A Nearby lobby must never launch a solo race, even via stale UI commands.
        if (this.state.overlay.type === 'nearby' ||
            (this.state.overlay.type === 'track-library' && this.state.overlay.purpose === 'nearby-host')) break
        this.startRace(undefined, command.ghostOpponent)
        break
      case 'start-feature-lab-race':
        if (this.state.overlay.type === 'race-setup' && this.dependencies.cloud.hasFeatureLab() && !this.state.cup && !locked && isFeatureLabSkin(command.skinId)) this.startRace(command.skinId)
        break
      case 'set-race-lighting':
        if (this.state.overlay.type === 'race-setup' && !locked) this.dependencies.update({ ...this.state, raceLighting: command.lighting })
        break
      case 'set-race-weather':
        if (this.state.overlay.type === 'race-setup' && !locked) this.dependencies.update({ ...this.state, raceWeather: command.weather })
        break
      case 'race-again': {
        this.repeatSavedRace()
        break
      }
      default:
        return false
    }
    return true
  }

  private canPauseRace(): boolean {
    if (this.state.mode !== 'race') return false
    const overlay = this.state.overlay
    switch (overlay.type) {
      case 'results':
      case 'garage': return false
      case 'track-share': return overlay.returnTo.type !== 'results'
      case 'nearby': return overlay.shareReturnTo?.type !== 'results'
      default: return true
    }
  }

  /** Only a paused solo run may be abandoned; cancel any ranked proof before publishing DNF. */
  private abandonPausedRace(): void {
    if (this.state.mode !== 'race' || this.state.overlay.type !== 'pause' || this.dependencies.nearbyActive()) return
    this.dependencies.ranked.cancel()
    this.dependencies.raceSession.abandon()
  }

  dispatchRaceLifecycle(command: AppCommand): boolean {
    switch (command.type) {
      case 'pause-race':
              if (this.canPauseRace()) {
                if (!this.dependencies.nearbyActive()) this.dependencies.raceSession.setPaused(true)
                this.dependencies.update({
                  ...this.state,
                  paused: true,
                  overlay: { type: 'pause' },
                })
              }
              break
      case 'abandon-race':
        this.abandonPausedRace()
        break
      case 'resume-race':
              if (this.state.mode === 'race' && this.state.overlay.type !== 'results' && this.state.overlay.type !== 'garage') {
                this.dependencies.raceSession.setPaused(false)
                this.dependencies.update({
                  ...this.state,
                  paused: false,
                  overlay: { type: 'none' },
                })
              }
              break
      case 'race-best-ghost': {
              const race = personalRematch(this.dependencies.raceSession.snapshot())
              if (this.state.mode === 'race' && !this.state.cup?.solo && race &&
                  this.dependencies.raceSession.ghostTime?.(race.track, race.setup) != null) {
                this.dependencies.raceSession.start(race.track, race.setup)
                if (!this.state.cup) this.rememberRace()
                this.dependencies.update({ ...this.state, paused: false, overlay: { type: 'none' }, notice: null })
              }
              break
            }
      default:
        return false
    }
    return true
  }

  dispatchRaceRestart(command: AppCommand): boolean {
    switch (command.type) {
      case 'restart-race':
  if (this.state.mode === 'race' && this.state.overlay.type !== 'garage' && !this.dependencies.nearbyActive()) {
    const cup = this.state.cup ? retryCupRace(this.state.cup) : null
    const savedCup = cup ? this.dependencies.cupFlow().persistCup(cup) : null
    this.dependencies.raceSession.restart()
    this.dependencies.update({
      ...this.state,
      paused: false,
      cup,
      cupProgress: savedCup?.progress ?? this.state.cupProgress,
      overlay: { type: 'none' },
      notice: savedCup?.notice ?? null,
    })
  }
  break
      default:
        return false
    }
    return true
  }

  private startSavedRace(saved: { race: LastRace; track: Track }): void {
    this.dependencies.raceSession.start(saved.track, withFreshStartGrid(saved.race.setup, Math.random))
    this.rememberRace()
    this.dependencies.update({ ...this.state, currentTrack: saved.track,
      editor: createEditorState(saved.track.points, saved.track.trees, saved.track.start, saved.track.terrain, saved.track),
      mode: 'race', paused: false, cup: null, overlay: { type: 'none' }, notice: null })
  }

  private async resumeSavedChallenge(saved: { race: LastRace; track: Track }): Promise<void> {
    if (this.restoringChallenge || this.state.mode !== 'home' || this.state.overlay.type !== 'none') return
    this.restoringChallenge = true
    const state = this.state
    const epoch = this.dependencies.challengeEpoch?.()
    const current = () => !this.dependencies.isDestroyed?.() && this.state === state &&
      this.dependencies.challengeEpoch?.() === epoch && this.dependencies.challengeOwner?.() === saved.race.challenge?.owner
    try {
      const track = await restoreLastChallenge(saved.race, saved.track, this.dependencies.receivedGhosts, this.dependencies.localSigner)
      if (!current()) return
      this.startSavedRace({ race: saved.race, track })
    } catch (error) {
      console.error('Saved challenge could not be reopened.', error)
      if (current()) this.dependencies.update({ ...this.state, raceAgainTrackName: undefined, notice: 'Challenge unavailable. Reopen it from your inbox.' })
    } finally {
      this.restoringChallenge = false
    }
  }

  rememberRace(): void {
    if (!this.dependencies.lastRaceStore) return
    const { track, setup } = this.dependencies.raceSession.snapshot()
    if (!track || !setup || setup.previewSkin || setup.cupPractice) return
    this.dependencies.lastRaceStore?.save({ trackId: track.id, course: courseIdentity(track), ...(track.inboxChallengeOrigin ? { challenge: track.inboxChallengeOrigin } : {}), setup: { ...setup, mode: setup.mode ?? 'normal', lighting: setup.lighting ?? track.lighting } })
  }

  resolveLastRace(): { race: LastRace; track: Track } | null {
    const race = this.dependencies.lastRaceStore?.load()
    if (!race) return null
    const track = this.dependencies.trackStore.find(race.trackId) ?? OFFICIAL_COURSES.find((entry) => entry.track.id === race.trackId)?.track
    if (!track || courseIdentity(track) !== race.course) return null
    const { path } = this.dependencies.geometry.get(track)
    if (!validateTrack(track, path.totalLength, path).ready) return null
    if (race.challenge) return this.dependencies.receivedGhosts && this.dependencies.challengeOwner?.() === race.challenge.owner ? { race, track } : null
    if (race.setup.mode === 'ghost' && this.dependencies.raceSession.ghostTime?.(track, race.setup) == null) return null
    return { race, track }
  }

  private soloSetup(track: Track, previewSkin?: VehiclePreviewSkinId, ghostOpponent?: RaceSetup['ghostOpponent']): RaceSetup {
    const { overlay, preferences, raceLighting, raceWeather } = this.state
    const preparing = overlay.type === 'race-setup'
    const selected = previewSkin ? { ...preferences, car: VEHICLE_SKIN_FEATURES[previewSkin].definition.car, raceMode: 'normal' as const } : preferences
    const setup = raceSetupFromPreferences(track, selected, preparing ? raceLighting ?? track.lighting : track.lighting,
      Math.random, preparing ? raceWeather : DEFAULT_WEATHER)
    if (previewSkin) return { ...setup, previewSkin, showBestGhost: false }
    if (setup.mode === 'ghost' && ghostOpponent && !track.inboxChallengeOrigin) return { ...setup, ghostOpponent }
    return setup
  }

  private startRace(previewSkin?: VehiclePreviewSkinId, ghostOpponent?: 'personal' | 'creator'): void {
    this.dependencies.ranked.cancel()
    const track = this.state.currentTrack
    if (!track) {
      this.dependencies.update({
        ...this.state,
        mode: 'editor',
        notice: 'Create a track before starting a race',
      })
      return
    }
    if (track.inboxChallengeOrigin && (this.state.overlay.type !== 'race-setup' || this.dependencies.challengeOwner?.() !== track.inboxChallengeOrigin.owner)) {
      this.dependencies.update({ ...this.state, notice: 'Reopen the challenge from its original inbox account.' })
      return
    }
    const { path } = this.dependencies.geometry.get(track)
    const validation = validateTrack(track, path.totalLength, path)
    if (validation.ready) {
      this.dependencies.raceSession.start(track, this.soloSetup(track, previewSkin, ghostOpponent))
      if (!previewSkin) this.rememberRace()
    }
    this.dependencies.update(
      validation.ready
        ? {
            ...this.state,
            mode: 'race',
            paused: false,
            overlay: { type: 'none' },
            notice: null,
          }
        : {
            ...this.state,
            mode: 'editor',
            paused: false,
            notice: validation.message,
          },
    )
  }
}
