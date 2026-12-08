import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { Persistence, TrackStore } from '@/application/ports/storage'
import type { TrackLibraryService } from '@/application/library/trackLibraryService'
import { isNearbyQuestWin } from '@/application/progression/questService'
import type { QuestEvent } from '@/domain/progression/quests'
import { getCarPaint } from '@/domain/progression/carPaint'
import { gridPositionsForPlayer } from '@/domain/race/startGrid'
import { createEditorState } from '@/domain/editor/editorState'
import { isSeededTrack } from '@/domain/track/trackCreator'
import type { Track } from '@/domain/model'
import type { NearbyRace } from './nearbyRace'

interface NearbyGameDependencies {
  readonly nearby: NearbyRace | undefined
  readonly raceSession: RaceSessionPort
  readonly library: TrackLibraryService
  readonly trackStore: Pick<TrackStore, 'failureReason'>
  readonly hasCloud: boolean
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly dispatch: (command: AppCommand) => void
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly persist: <T>(result: Persistence<T>, complete: (value: T) => void) => void
  readonly discardPendingEditorSave: () => void
  readonly economyAvailable: () => boolean
  readonly recordQuestActivity: (event: QuestEvent) => void
}

/** Own the Nearby lobby/race lifecycle, including the pre-race track and share acknowledgements. */
export class NearbyGameCoordinator {
  private beforeNearbyTrack: Track | null | undefined
  private unsubscribeNearby: (() => void) | undefined
  private unsubscribeNearbyStart: (() => void) | undefined
  private unsubscribeNearbyCountdown: (() => void) | undefined
  private nearbyQuestWinRecorded = false

  constructor(private readonly dependencies: NearbyGameDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  get activeRace(): boolean { return this.beforeNearbyTrack !== undefined }

  connect(): void {
    const dependencies = this.dependencies
    dependencies.nearby?.setIdentity(this.state.preferences.playerIdentity)
    dependencies.nearby?.setPaintProvider?.(car => getCarPaint(this.state.quests?.ledger.paintGarage, car).equipped)
    dependencies.nearby?.setNeonColorProvider?.(() => this.state.preferences.neonColor)
    dependencies.nearby?.setSkinProvider?.(car => car === 'yellow' && this.state.quests?.vintageSkin === 'equipped' ? 'yellow:vintage' : undefined)
    dependencies.nearby?.setDisplayName(this.state.preferences.displayName)
    this.unsubscribeNearbyStart = dependencies.nearby?.onStart(({ track, car, laps, lighting, gridSlot, startsAt }) => {
      if (this.state.overlay.type !== 'nearby' &&
          !(this.state.mode === 'race' && this.state.overlay.type === 'results')) return
      this.nearbyQuestWinRecorded = false
      if (this.beforeNearbyTrack === undefined) this.beforeNearbyTrack = this.state.currentTrack
      dependencies.raceSession.start(track, {
        car, laps, lighting, difficulty: this.state.preferences.difficulty, mode: 'nearby',
        gridPositions: gridPositionsForPlayer(gridSlot),
      }, startsAt)
      this.dependencies.update({ ...this.state, mode: 'race', currentTrack: track, paused: false, cup: null, overlay: { type: 'none' }, notice: null })
    })
    this.unsubscribeNearbyCountdown = dependencies.nearby?.onCountdown((startsAt) => {
      dependencies.raceSession.scheduleNearbyStart?.(startsAt)
    })
    this.unsubscribeNearby = dependencies.nearby?.subscribe(() => {
      const status = dependencies.nearby?.snapshot()
      if (status?.phase === 'racing' && this.recordNearbyQuestWin() && this.state.overlay.type === 'results') {
        this.dependencies.update({ ...this.state, notice: null })
      }
      if (this.state.overlay.type === 'nearby' && !this.state.overlay.shareReturnTo && this.state.mode === 'race' &&
          status?.phase === 'idle' && status.error) {
        this.dependencies.update({ ...this.state, mode: 'home', paused: false, overlay: { type: 'none' }, notice: status.error })
        return
      }
      if (this.state.overlay.type === 'nearby') {
        // A failed/disconnected initial lobby must not keep a stale confirmation.
        this.dependencies.update(status?.phase === 'idle' && this.state.overlay.confirmLeave
          ? { ...this.state, overlay: { type: 'nearby' } }
          : { ...this.state })
        return
      }
      if (status?.phase === 'lobby' && this.state.mode === 'race' && this.beforeNearbyTrack !== undefined && this.state.overlay.type === 'results') {
        this.dependencies.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
        return
      }
      if (status?.phase !== 'idle' || !status.error || this.state.mode !== 'race' ||
          this.beforeNearbyTrack === undefined) return
      if (this.state.overlay.type === 'results') {
        this.dependencies.update({ ...this.state, notice: status.error })
      } else {
        this.dependencies.update({ ...this.state, mode: 'home', paused: false, overlay: { type: 'none' }, notice: status.error })
      }
    })
  }

  destroy(): void {
    this.unsubscribeNearby?.()
    this.unsubscribeNearbyStart?.()
    this.unsubscribeNearbyCountdown?.()
    this.dependencies.nearby?.destroy()
  }

  dispatchLobby(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-nearby':
        if (this.dependencies.nearby || this.dependencies.hasCloud) this.dependencies.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
        break
      case 'scan-nearby':
        if (this.state.overlay.type === 'nearby') {
          this.dependencies.nearby?.scan(this.state.preferences.car)
        }
        break
      case 'scan-nearby-track':
        if (this.state.overlay.type === 'nearby') {
          this.dependencies.nearby?.scan(this.state.preferences.car, 'share')
        }
        break
      case 'nearby-scene-ready':
        if (this.state.mode === 'race' && this.beforeNearbyTrack !== undefined) {
          this.dependencies.nearby?.sceneReady()
        }
        break
      case 'nearby-race-again':
        if (this.state.mode === 'race' && this.state.overlay.type === 'results') {
          this.dependencies.nearby?.start()
        }
        break
      case 'nearby-select-next-track':
        if (this.state.mode === 'race' && this.state.overlay.type === 'results' &&
            this.dependencies.nearby?.snapshot().canRematch) {
          this.dependencies.update({ ...this.state, overlay: { type: 'track-library', purpose: 'nearby' }, ...this.dependencies.librarySnapshot() })
        }
        break
      case 'leave-nearby':
        if (this.state.mode === 'race' && this.beforeNearbyTrack !== undefined) {
          this.dependencies.dispatch({ type: 'go-home' })
        } else if (this.state.overlay.type === 'nearby' && this.state.overlay.confirmLeave) {
          this.dependencies.update({ ...this.state, overlay: { type: 'none' }, notice: null })
        }
        break
      default:
        return false
    }
    return true
  }

  dispatchTrackTransfer(command: AppCommand): boolean {
    switch (command.type) {
      case 'send-nearby-track': {
  const nearby = this.dependencies.nearby
  if (nearby?.snapshot().phase !== 'idle') {
    this.dependencies.update({ ...this.state, notice: 'Nearby sharing is unavailable right now.' })
    break
  }
  const overlay = this.state.overlay
  if (overlay.type !== 'track-share' || overlay.track !== command.track) break
  const track = overlay.track
  if (isSeededTrack(track)) {
    this.dependencies.update({ ...this.state, notice: 'Built-in tracks cannot be shared.' })
    break
  }
  nearby.hostShare(track, overlay.challenge)
  this.dependencies.update({ ...this.state, overlay: { type: 'nearby', shareReturnTo: overlay.returnTo }, notice: null })
  break
}
      case 'save-nearby-track': {
              const nearby = this.dependencies.nearby
              const track = nearby?.pendingSharedTrack()
              if (!track) break
              this.dependencies.persist(this.dependencies.library.importShared(track), saved => {
                const currentShare = nearby?.pendingSharedTrack() === track
                if (!saved.ok) {
                  if (currentShare) nearby?.recordShareSaveFailure(this.dependencies.trackStore.failureReason?.() ?? 'storage_rejected')
                  this.dependencies.update({ ...this.state, notice: saved.message })
                  return
                }
                if (currentShare) nearby?.respondToShare(true)
                this.dependencies.update({ ...this.state, ...this.dependencies.librarySnapshot(), notice: `Saved "${saved.track.name}" to your library.` })
              })
              break
            }
      case 'decline-nearby-track':
              this.dependencies.nearby?.respondToShare(false)
              break
      default:
        return false
    }
    return true
  }

  selectNearbyRematch(track: Track): void {
    if (!this.dependencies.nearby?.selectNextTrack(track)) return
    this.dependencies.update({ ...this.state, overlay: { type: 'results' }, notice: null })
    this.dependencies.nearby.start()
  }

  selectNearbyHost(track: Track, available: boolean): void {
    const nearby = this.dependencies.nearby
    if (!nearby || !available) {
      this.dependencies.update({ ...this.state, notice: 'Nearby hosting is unavailable. Try again.' })
      return
    }
    this.dependencies.discardPendingEditorSave()
    this.dependencies.update({
      ...this.state,
      currentTrack: track,
      editor: createEditorState(track.points, track.trees, track.start, track.terrain, track),
      raceLighting: track.lighting,
      overlay: { type: 'nearby' },
      notice: null,
    })
    nearby.host({
      track, car: this.state.preferences.car, lighting: track.lighting,
      laps: track.routeKind === 'point-to-point' ? 1 : this.state.preferences.raceLaps ?? 2,
    })
  }

  closeNearbyOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type !== 'nearby') return false
    if (overlay.shareReturnTo) {
      this.dependencies.update({ ...this.state, overlay: overlay.shareReturnTo, notice: null })
      if (this.state.mode === 'race') this.dependencies.nearby?.close()
      return true
    }
    if (overlay.confirmLeave) {
      this.dependencies.update({ ...this.state, overlay: { type: 'nearby' } })
      return true
    }
    const status = this.dependencies.nearby?.snapshot()
    const connectedRace = status?.purpose === 'race' &&
      (status.phase === 'hosting' || status.phase === 'waiting' || status.phase === 'preparing' ||
        status.phase === 'lobby' || status.phase === 'staging')
    if (connectedRace || (this.state.mode === 'race' && this.beforeNearbyTrack !== undefined)) {
      this.dependencies.update({ ...this.state, overlay: { type: 'nearby', confirmLeave: true } })
      return true
    }
    this.dependencies.update({ ...this.state, overlay: { type: 'none' }, notice: null })
    return true
  }

  recordNearbyQuestWin(): boolean {
    const { nearby } = this.dependencies
    if (!this.dependencies.economyAvailable() || !nearby || this.nearbyQuestWinRecorded || this.state.mode !== 'race' ||
        this.beforeNearbyTrack === undefined || nearby.snapshot().phase !== 'racing' ||
        !isNearbyQuestWin(nearby.standings())) return false
    this.nearbyQuestWinRecorded = true
    this.dependencies.recordQuestActivity({ kind: 'race', activities: ['win'] })
    return true
  }

  restoreNearbyTrack(state: AppSnapshot, leavingRace: boolean): AppSnapshot {
    if (!leavingRace || this.beforeNearbyTrack === undefined) return state
    const restored = { ...state, currentTrack: this.beforeNearbyTrack }
    this.beforeNearbyTrack = undefined
    return restored
  }
}
