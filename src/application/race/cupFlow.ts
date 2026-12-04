import { decodeWeeklySubmissionGhosts } from '@/domain/race/weeklyCupGhost'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import { isCupMutationAcknowledgement, type CloudProgressPort } from '@/application/progression/cloudProgress'
import type { CupStore } from '@/application/ports/storage'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { Track } from '@/domain/model'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { validateTrack } from '@/domain/track/trackValidation'
import { isWeeklyCupId, weeklyCup, weeklyCupId, validCupName, PODIUM_CUP_START, SOLO_WEEKLY_BOARD } from '@/domain/race/cupLeaderboard'
import { DEFAULT_CUP_TRACK_IDS, CURATED_CUP_TRACK_IDS, cupLineupForView, completedCupSubmission, cupPublicationKey, cupPublicationOwner, cupPublicationOpen, pendingCupPublications, MAX_PENDING_CUP_PUBLICATIONS, cupTrackIds, cupRoundCount, validCupLineup, cupStandings, createCup, createSoloWeeklyCup, advanceCup, cupGridPositions, moveCupTrack, removeCupTrack, type CircuitCup, type CupProgress } from '@/application/race/circuitCup'

type CupCommand = Extract<AppCommand, { type: 'open-cup' | 'cup-navigate' | 'cup-add-track' | 'cup-load-curated' | 'cup-load-classic' | 'cup-remove-track' | 'cup-move-track' | 'start-cup' | 'start-weekly-cup' | 'host-nearby-cup' | 'resume-cup' | 'next-cup-race' | 'cup-publish-completed' | 'cup-discard-publication' }>

interface CupFlowDependencies {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly tracks: () => readonly Track[]
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly goHome: () => void
  readonly cupStore: CupStore | undefined
  readonly cloud: CloudProgressPort | undefined
  readonly isOnline: () => boolean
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
  private publication: AbortController | undefined
  private weeklyStart: AbortController | undefined

  constructor(private readonly dependencies: CupFlowDependencies) {}

  get previousTrack(): Track | null { return this.preCupTrack }

  destroy(): void { this.publication?.abort(); this.publication = undefined; this.weeklyStart?.abort(); this.weeklyStart = undefined }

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
      case 'cup-navigate':
        if (this.state.overlay.type === 'cup' && !this.state.overlay.returnTo) {
          this.update({ ...this.state, overlay: { ...this.state.overlay, view: command.view }, notice: null })
        }
        break
      case 'cup-add-track':
        if (this.state.overlay.type === 'cup' &&
            (this.state.cupProgress?.lineup?.length ?? DEFAULT_CUP_TRACK_IDS.length) < 12) {
          this.update({ ...this.state, overlay: { type: 'track-library', purpose: 'cup',
            ...(this.state.overlay.returnTo ? { cupReturnTo: this.state.overlay.returnTo } : {}),
            ...(this.state.overlay.view === 'custom' || this.state.overlay.view === 'nearby' ? { cupView: this.state.overlay.view } : {}) }, ...this.dependencies.librarySnapshot(), notice: null })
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
        if (this.state.overlay.type !== 'cup' || !this.preserveStoredRewards()) break
        const ids = cupLineupForView(this.state.overlay.view, this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS)
        if (!this.validateCupTracks(ids) || !this.preserveCompletedCheckpoint()) break
        this.preCupTrack = this.state.currentTrack
        this.launchCupRace(createCup(this.state.preferences.car, this.state.preferences.difficulty, ids, this.dependencies.rewardOwner?.()))
        break
      }
      case 'start-weekly-cup':
        void this.startWeekly(command.week)
        break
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
        if (cup.weeklyId !== undefined && cup.rounds.length < cupRoundCount(cup) && (!this.weeklyOwner() || cup.rewardOwner !== this.weeklyOwner())) {
          this.update({ ...this.state, notice: 'Connect the original Google account in Profile to resume the Weekly Cup.' })
          break
        }
        if (cup.solo && cup.leaderGhost === undefined && cup.rounds.length < cupRoundCount(cup)) {
          this.update({ ...this.state, notice: 'Start a new Weekly Cup to race the global leader.' })
          break
        }
        if (cup.solo && (cup.weeklyId === undefined || cup.car !== weeklyCup(cup.weeklyId).car)) {
          this.update({ ...this.state, notice: 'This Cup used the wrong car. Start a new Weekly Cup.' })
          break
        }
        this.preCupTrack = this.state.currentTrack
        if (!this.validateCupTracks(cupTrackIds(cup))) break
        if (cup.rounds.length > cup.index && cup.index === cupRoundCount(cup) - 1) {
          this.update({ ...this.state, cup, overlay: { type: 'cup-final' } })
        } else {
          this.launchCupRace(cup.rounds.length > cup.index ? advanceCup(cup) : cup)
        }
        break
      }
      case 'cup-publish-completed': {
        if (this.state.overlay.type !== 'cup' || this.state.overlay.view !== 'completed') break
        const pending = pendingCupPublications(this.state.cupProgress)
        const latest = this.state.cupProgress?.lastCompleted
        const completed = command.index === undefined
          ? pending.find(cup => latest && cupPublicationKey(cup) === cupPublicationKey(latest))
          : pending[command.index]
        if (completed) void this.publish(completed, false)
        break
      }
      case 'cup-discard-publication': {
        if (this.state.overlay.type !== 'cup' || this.state.overlay.view !== 'completed') break
        const progress = this.state.cupProgress
        const pending = pendingCupPublications(progress)
        const cup = pending[command.index]
        if (!progress || !cup || !this.preserveReward(cup)) break
        const owner = cupPublicationOwner(cup)
        if (cupPublicationOpen(cup) && owner && owner !== this.dependencies.rewardOwner?.()) {
          this.update({ ...this.state, notice: 'Connect the original account to remove this pending result.' })
          break
        }
        this.commitProgress({ ...progress, pendingPublications: pending.filter((_, index) => index !== command.index) })
        break
      }
      case 'next-cup-race':
        if (this.publication) break
        if (this.state.cup && (this.state.overlay.type === 'results' || this.state.overlay.type === 'cup-final')) {
          if (this.state.cup.index === cupRoundCount(this.state.cup) - 1) {
            const completed = this.state.cup
            if (completed.rounds.length !== cupRoundCount(completed) || !this.preserveStoredRewards() || !this.preserveReward(completed)) break
            const placement = completed.solo ? 0 : cupStandings(completed).findIndex(driver => driver.id === 'player') + 1
            const previous = this.state.cupProgress?.bestPlacement ?? null
            const run = completedCupSubmission(completed)
            const progress: CupProgress = { ...this.state.cupProgress,
              checkpoint: null, bestPlacement: placement > 0 ? Math.min(previous ?? placement, placement) : previous,
              lineup: this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS }
            const archived = run ? this.archiveCompletion(progress, completed) : progress
            if (!archived || !this.commitProgress(archived)) break
            const canPublish = cupPublicationOpen(completed)
            if (!command.localOnly && run && this.dependencies.cloud?.publishCupResult && this.dependencies.cloud.snapshot()?.userId &&
                !this.dependencies.cloud.requiresReconnect?.() && this.dependencies.isOnline() &&
                canPublish) {
              void this.publish(completed, true)
            } else {
              this.dependencies.goHome()
              this.update({ ...this.state, notice: run ? canPublish ? 'Cup saved locally. Open Completed Cups to publish later.' : 'Weekly Cup ended. Result saved locally.' : null })
            }
          } else {
            if (this.state.cup.rounds.length <= this.state.cup.index) break
            this.launchCupRace(advanceCup(this.state.cup))
          }
        }
        break
    }
  }

  private weeklyOwner(): string | undefined {
    const cloud = this.dependencies.cloud
    return this.dependencies.isOnline() && !cloud?.requiresReconnect?.() ? cloud?.snapshot()?.userId : undefined
  }

  private async startWeekly(week: number): Promise<void> {
    if (this.weeklyStart || this.state.overlay.type !== 'cup') return
    const owner = this.weeklyOwner()
    const cloud = this.dependencies.cloud
    if (!owner || !cloud?.weeklyLeaderGhost) {
      this.update({ ...this.state, notice: 'Connect your Google account in Profile and go online to enter the Weekly Cup.' })
      return
    }
    if (!isWeeklyCupId(week) || week !== weeklyCupId(Date.now())) {
      this.update({ ...this.state, notice: 'The weekly championship changed. Reopen Cup to start this week.' })
      return
    }
    if (!this.validateCupTracks(weeklyCup(week).trackIds) || !this.preserveStoredRewards() || !this.preserveCompletedCheckpoint()) return
    const overlay = this.state.overlay
    const epoch = cloud.accountEpoch?.()
    const controller = new AbortController()
    this.weeklyStart = controller
    this.update({ ...this.state, weeklyCupLoading: true, notice: null })
    try {
      const leader = await cloud.weeklyLeaderGhost(week, controller.signal)
      if (controller.signal.aborted || this.state.overlay !== overlay) return
      if (this.weeklyOwner() !== owner || cloud.accountEpoch?.() !== epoch || week !== weeklyCupId(Date.now())) throw new Error('Account or week changed. Retry the Weekly Cup.')
      if (leader && leader.rounds.some(round => {
        const track = this.cupTrack(round.trackId)
        return !track || (track.raceRevision ?? track.updatedAt) !== round.revision
      })) throw new Error('The leader uses a different track revision. Update the game.')
      this.preCupTrack = this.state.currentTrack
      this.launchCupRace({ ...createSoloWeeklyCup(week, owner), leaderGhost: leader })
    } catch (error) {
      if (!controller.signal.aborted && this.state.overlay === overlay) this.update({ ...this.state, notice: error instanceof Error ? error.message : 'Could not download the leader ghost.' })
    } finally {
      if (this.weeklyStart === controller) {
        this.weeklyStart = undefined
        this.update({ ...this.state, weeklyCupLoading: false })
      }
    }
  }

  /** Finish is the explicit publication intent. The result is durable before the request starts. */
  private async publish(cup: CircuitCup, finish: boolean): Promise<void> {
    if (this.publication) return
    const run = completedCupSubmission(cup)
    const cloud = this.dependencies.cloud
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    if (cupPublicationOwner(cup) && cupPublicationOwner(cup) !== owner) {
      if (finish) this.dependencies.goHome()
      this.update({ ...this.state, notice: 'Cup saved locally. Connect the original account to publish.' })
      return
    }
    if (!run || !cloud?.publishCupResult || !owner || cloud.requiresReconnect?.() || !this.dependencies.isOnline()) {
      if (finish) this.dependencies.goHome()
      this.update({ ...this.state, notice: 'Cup saved locally. Connect your account to publish.' })
      return
    }
    if (!cupPublicationOpen(cup)) {
      if (finish) this.dependencies.goHome()
      this.update({ ...this.state, notice: 'This weekly Cup has ended. The result remains saved locally.' })
      return
    }
    // Bind unowned legacy/guest results on the first explicit publication attempt, durably,
    // before any network request. Never let a later account adopt a failed submission.
    let key = cupPublicationKey(cup)
    const original = this.state.cupProgress
    const pending = pendingCupPublications(original)
    if (!original || !pending.some(entry => cupPublicationKey(entry) === key)) return
    if (!cupPublicationOwner(cup)) {
      const bound = { ...cup, publicationOwner: owner }
      const latest = original.lastCompleted
      const updated = { ...original,
        pendingPublications: pending.map(entry => cupPublicationKey(entry) === key ? bound : entry),
        ...(latest && cupPublicationKey(latest) === key ? { lastCompleted: bound } : {}) }
      if (!this.commitProgress(updated)) {
        if (finish) {
          const notice = this.state.notice
          this.dependencies.goHome()
          this.update({ ...this.state, notice })
        }
        return
      }
      key = cupPublicationKey(bound)
    }
    const name = this.state.preferences.displayName?.trim().slice(0, 32)
    const controller = new AbortController()
    this.publication = controller
    this.update({ ...this.state, cupPublishing: true, notice: null })
    let notice: string
    try {
      const ghosts = decodeWeeklySubmissionGhosts(cup.roundGhosts, run)
      if (cup.solo && cup.leaderGhost !== undefined && !ghosts) throw new Error('Complete replay recordings are required for a new Weekly Cup result.')
      const result = ghosts
        ? await cloud.publishCupResult(run, validCupName(name) ? name : 'Player', controller.signal, ghosts)
        : await cloud.publishCupResult(run, validCupName(name) ? name : 'Player', controller.signal)
      if (controller.signal.aborted) return
      if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) throw new Error('Account changed during publication.')
      if (!isCupMutationAcknowledgement(result, 'publish') && !result.personalBest) throw new Error('The server did not confirm your result.')
      const progress = this.state.cupProgress
      if (!progress) throw new Error('Local Cup progress is unavailable.')
      const latest = progress.lastCompleted
      const saved: CupProgress = { ...progress,
        pendingPublications: pendingCupPublications(progress).filter(entry => cupPublicationKey(entry) !== key),
        ...(latest && cupPublicationKey(latest) === key ? { lastCompletedPublished: true } : {}) }
      const error = this.saveCupProgress(saved)
      // A failed local confirmation must leave the pending record and status unchanged.
      // Repeating the server request is safe because it only retains the account's best.
      if (!error) this.update({ ...this.state, cupProgress: saved })
      notice = error ? 'Result accepted online, but local confirmation could not be saved. Retry from Completed Cups.' :
        run.board === SOLO_WEEKLY_BOARD && run.week !== undefined && run.week >= PODIUM_CUP_START ? 'Cup published · Podium rewards are based on final weekly standings.' : 'Cup published · Your best is saved online.'
    } catch (error) {
      if (controller.signal.aborted) return
      notice = 'Cup saved locally. Publication not confirmed: ' + (error instanceof Error ? error.message : 'Unknown error')
    } finally {
      if (this.publication === controller) this.publication = undefined
    }
    this.update({ ...this.state, cupPublishing: false })
    if (finish) this.dependencies.goHome()
    this.update({ ...this.state, notice })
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

  private preserveStoredRewards(): boolean {
    return this.preserveReward(this.state.cupProgress?.checkpoint) &&
      this.preserveReward(this.state.cupProgress?.lastCompleted) &&
      pendingCupPublications(this.state.cupProgress).filter(cup => cupPublicationOpen(cup)).every(cup => this.preserveReward(cup))
  }

  private archiveCompletion(progress: CupProgress, cup: CircuitCup): CupProgress | undefined {
    const pending = pendingCupPublications(progress)
    const key = cupPublicationKey(cup)
    if (!pending.some(entry => cupPublicationKey(entry) === key)) {
      const now = Date.now()
      if (cupPublicationOpen(cup, now) && pending.filter(entry => cupPublicationOpen(entry, now)).length >= MAX_PENDING_CUP_PUBLICATIONS) {
        this.update({ ...this.state, notice: 'Pending Cup results are full. Publish or discard a saved result before continuing.' })
        return undefined
      }
      return { ...progress, lastCompleted: cup, lastCompletedPublished: false, pendingPublications: [...pending, cup] }
    }
    return { ...progress, lastCompleted: cup, lastCompletedPublished: false, pendingPublications: pending }
  }

  private preserveCompletedCheckpoint(): boolean {
    const progress = this.state.cupProgress
    const checkpoint = progress?.checkpoint
    if (!progress || !checkpoint || !completedCupSubmission(checkpoint)) return true
    const archived = this.archiveCompletion(progress, checkpoint)
    return Boolean(archived && this.commitProgress(archived))
  }

  private commitProgress(progress: CupProgress): boolean {
    const notice = this.saveCupProgress(progress)
    if (notice) { this.update({ ...this.state, notice }); return false }
    this.update({ ...this.state, cupProgress: progress, notice: null })
    return true
  }

  private saveCupProgress(progress: CupProgress): string | null {
    return this.dependencies.cupStore?.save(progress) === false
      ? 'Cup progress could not be saved on this device.'
      : null
  }

  persistCup(checkpoint: CircuitCup): { progress: CupProgress; notice: string | null } {
    const progress: CupProgress = { ...this.state.cupProgress, checkpoint, bestPlacement: this.state.cupProgress?.bestPlacement ?? null,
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
    const playerTuning = cup.solo ? playerTuningForBuild(cup.car, this.state.preferences.playerBuilds?.[cup.car]) : undefined
    this.dependencies.raceSession.start(track, {
      car: cup.car,
      ...(playerTuning ? { playerTuning } : {}),
      difficulty: cup.difficulty,
      laps: 1,

      mode: cup.solo ? 'time-trial' : 'normal',
      ...(cup.solo ? { weeklyGhost: cup.leaderGhost?.rounds[cup.index]?.replay ?? null,
        ...(cup.leaderGhost ? { weeklyGhostName: cup.leaderGhost.name } : {}) } : {}),
      gridPositions: cup.solo ? [0, 1, 2, 3] : cupGridPositions(cup),
    })
    const { progress, notice } = this.persistCup(cup)
    this.update({ ...this.state, cup, cupProgress: progress, currentTrack: track, mode: 'race', paused: false, overlay: { type: 'none' }, notice })
  }
}
