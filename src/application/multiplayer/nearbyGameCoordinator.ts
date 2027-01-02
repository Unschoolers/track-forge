import { PartyRound } from '../party/partyRound'
import { isNearbyRoomOverlay } from './nearbyGaragePolicy'
import { raceShopAppearance } from '@/application/race/raceShopAppearance'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { RaceSetup, RaceSessionPort } from '@/application/race/raceSession'
import type { Persistence, Preferences, TrackStore } from '@/application/ports/storage'
import type { TrackLibraryService } from '@/application/library/trackLibraryService'
import { isNearbyQuestWin } from '@/application/progression/questService'
import type { QuestEvent } from '@/domain/progression/quests'
import { getCarPaint } from '@/domain/progression/carPaint'
import { playerDriftTrial } from '@/application/race/driftPreview'
import { retuneRaceSetup } from '@/application/race/raceSetup'
import { gridPositionsForPlayer } from '@/domain/race/startGrid'
import { createEditorState } from '@/domain/editor/editorState'
import { isSeededTrack } from '@/domain/track/trackCreator'
import type { Track } from '@/domain/model'
import type { NearbyRace, NearbyStart } from './nearbyRace'

type RoomStatus = ReturnType<NearbyRace['snapshot']> | undefined
type NearbyOverlay = Extract<AppSnapshot['overlay'], { type: 'nearby' }>

function connectedRace(status: RoomStatus) {
  return status?.purpose === 'race' && ['hosting', 'waiting', 'preparing', 'lobby', 'staging'].includes(status.phase)
}

function nearbyRaceSetup(start: NearbyStart, preferences: Preferences): RaceSetup {
  const { track, car, laps, lighting, weather, gridSlot } = start
  const setup: RaceSetup = {
    car, laps, lighting, weather, difficulty: preferences.difficulty, mode: 'nearby',
    gridPositions: gridPositionsForPlayer(gridSlot),
  }
  if (start.stockCup || start.party) return setup
  if (!track.drift) return retuneRaceSetup(setup, preferences)
  return { ...setup, driftTrial: playerDriftTrial(track.drift.seconds, car, preferences) }
}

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

  private get showingRaceResults(): boolean {
    return this.state.mode === 'race' && this.state.overlay.type === 'results'
  }

  private get inNearbyRace(): boolean {
    return this.state.mode === 'race' && this.activeRace
  }

  private get nearbyOverlay() {
    const overlay = this.state.overlay
    return overlay.type === 'nearby' ? overlay : undefined
  }

  private scan(purpose?: 'share'): void {
    if (!this.nearbyOverlay) return
    this.dependencies.nearby?.scan(this.state.preferences.car, purpose)
  }

  private leaveFailedRace(error: string): void {
    this.dependencies.update({ ...this.state, mode: 'home', paused: false, overlay: { type: 'none' }, notice: error })
  }

  connect(): void {
    const dependencies = this.dependencies
    dependencies.nearby?.setIdentity(this.state.preferences.playerIdentity)
    dependencies.nearby?.setPaintProvider?.(car => getCarPaint(this.state.quests?.ledger.paintGarage, car).equipped)
    dependencies.nearby?.setAppearanceProvider?.(car => raceShopAppearance(this.state, car))
    dependencies.nearby?.setSkinProvider?.(car => equippedVehicleSkin(this.state.quests, car))
    dependencies.nearby?.setDisplayName(this.state.preferences.displayName)
    this.unsubscribeNearbyStart = dependencies.nearby?.onStart(start => {
      if (!isNearbyRoomOverlay(this.state.overlay) && !this.showingRaceResults) return
      this.nearbyQuestWinRecorded = false
      if (this.beforeNearbyTrack === undefined) this.beforeNearbyTrack = this.state.currentTrack
      const { track, startsAt } = start
      const setup = nearbyRaceSetup(start, this.state.preferences)
      const party = start.party && dependencies.nearby && new PartyRound(dependencies.nearby, start.party, start.gridSlot)
      dependencies.raceSession.start(track, party ? { ...setup, party } : setup, startsAt)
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
      if (this.handleNearbyGarageDisconnect(status)) return
      if (this.nearbyOverlay) {
        this.refreshNearbyOverlay(status)
        return
      }
      this.refreshActiveRace(status)
    })
  }

  private refreshActiveRace(status: RoomStatus) {
    if (!this.inNearbyRace || !status) return
    if (status.phase === 'lobby') {
      const party = this.dependencies.raceSession.snapshot()?.setup?.party
      if (this.showingRaceResults || party?.state.phase === 'finished') {
        this.dependencies.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
      }
      return
    }
    if (status.phase !== 'idle' || !status.error) return
    if (this.showingRaceResults) this.dependencies.update({ ...this.state, notice: status.error })
    else this.leaveFailedRace(status.error)
  }

  private handleNearbyGarageDisconnect(status: ReturnType<NearbyRace['snapshot']> | undefined): boolean {
    const overlay = this.state.overlay
    if (overlay.type !== 'garage' || overlay.returnTo !== 'nearby' || status?.phase !== 'idle' || !status.error) return false
    if (this.inNearbyRace) this.leaveFailedRace(status.error)
    else this.dependencies.update({ ...this.state, overlay: { type: 'nearby' }, notice: status.error })
    return true
  }

  private refreshNearbyOverlay(status: ReturnType<NearbyRace['snapshot']> | undefined): void {
    const overlay = this.nearbyOverlay
    if (!overlay) return
    if (!overlay.shareReturnTo && this.state.mode === 'race' && status?.phase === 'idle' && status.error) {
      this.leaveFailedRace(status.error)
      return
    }
    if (overlay.rematch && !status?.canRematch) {
      const next = status?.phase === 'lobby' ? 'nearby' : 'results'
      this.dependencies.update({ ...this.state, overlay: { type: next }, notice: null })
      return
    }
    // A failed/disconnected initial lobby must not keep a stale confirmation.
    this.dependencies.update(status?.phase === 'idle' && overlay.confirmLeave
      ? { ...this.state, overlay: { type: 'nearby' } }
      : { ...this.state })
  }

  destroy(): void {
    this.unsubscribeNearby?.()
    this.unsubscribeNearbyStart?.()
    this.unsubscribeNearbyCountdown?.()
    this.dependencies.nearby?.destroy()
  }

  private receiveTrack(): void {
    if (!this.dependencies.nearby) return
    if (this.state.overlay.type === 'track-library' && this.state.overlay.purpose === 'edit') {
      const returnTo = this.state.overlay
      this.dependencies.update({ ...this.state, overlay: { type: 'nearby', shareReturnTo: returnTo }, notice: null })
    }
    this.scan('share')
  }

  private requestOrConfirmLeave(): void {
    if (this.inNearbyRace && this.nearbyOverlay?.confirmLeave) {
      this.dependencies.dispatch({ type: 'go-home' })
    } else if (this.inNearbyRace) {
      const returnTo = this.state.overlay.type === 'pause' || this.state.overlay.type === 'results' || this.state.overlay.type === 'cup-final'
        ? this.state.overlay.type : undefined
      this.dependencies.update({ ...this.state, overlay: { type: 'nearby', confirmLeave: true, ...(returnTo ? { leaveReturnTo: returnTo } : {}) } })
    } else if (this.nearbyOverlay?.confirmLeave) {
      this.dependencies.update({ ...this.state, overlay: { type: 'none' }, notice: null })
    }
  }

  dispatchLobby(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-nearby':
        if (this.dependencies.nearby || this.dependencies.hasCloud) this.dependencies.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
        break
      case 'scan-nearby': this.scan(); break
      case 'scan-nearby-track': this.receiveTrack(); break
      case 'nearby-scene-ready':
        if (this.inNearbyRace) {
          this.dependencies.nearby?.sceneReady()
        }
        break
      case 'nearby-race-again':
        if (this.showingRaceResults && this.dependencies.nearby?.snapshot().canRematch) this.openRematchSetup()
        break
      case 'nearby-select-next-track':
        if (this.showingRaceResults &&
            this.dependencies.nearby?.snapshot().canRematch) {
          this.dependencies.update({ ...this.state, overlay: { type: 'track-library', purpose: 'nearby' }, ...this.dependencies.librarySnapshot() })
        }
        break
      case 'leave-nearby': this.requestOrConfirmLeave(); break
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
    if (this.dependencies.nearby?.selectNextTrack(track)) this.openRematchSetup()
  }

  private openRematchSetup(): void {
    this.dependencies.update({ ...this.state, overlay: { type: 'nearby', rematch: true }, notice: null })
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
    if (overlay.rematch) {
      this.dependencies.update({ ...this.state, overlay: { type: 'results' }, notice: null })
      return true
    }
    if (overlay.shareReturnTo) {
      this.dependencies.update({ ...this.state, overlay: overlay.shareReturnTo, notice: null })
      if (this.state.mode === 'race') this.dependencies.nearby?.close()
      return true
    }
    if (overlay.confirmLeave) {
      this.stayInRoom(overlay)
      return true
    }
    if (this.inNearbyRace || connectedRace(this.dependencies.nearby?.snapshot())) {
      this.dependencies.update({ ...this.state, overlay: { type: 'nearby', confirmLeave: true } })
      return true
    }
    this.dependencies.update({ ...this.state, overlay: { type: 'none' }, notice: null })
    return true
  }

  private stayInRoom(overlay: NearbyOverlay) {
    const { raceSession, nearby } = this.dependencies
    const race = raceSession.snapshot()
    const previous = race?.result ? 'results' : overlay.leaveReturnTo
    const lobby = previous === 'results' || race?.setup?.party
    const returnTo = lobby && nearby?.snapshot().phase === 'lobby' ? undefined : previous
    this.dependencies.update({ ...this.state, overlay: returnTo ? { type: returnTo } : { type: 'nearby' } })
  }

  recordNearbyQuestWin(): boolean {
    const { nearby } = this.dependencies
    if (!this.dependencies.economyAvailable() || !nearby || this.nearbyQuestWinRecorded ||
        !this.inNearbyRace || nearby.snapshot().phase !== 'racing') return false
    const { party, driftTrial, car } = this.dependencies.raceSession.snapshot().setup ?? {}
    if (party || driftTrial || !isNearbyQuestWin(nearby.standings())) return false
    this.nearbyQuestWinRecorded = true
    this.dependencies.recordQuestActivity({ kind: 'race', activities: ['win'], ...(car ? { car } : {}) })
    return true
  }

  restoreNearbyTrack(state: AppSnapshot, leavingRace: boolean): AppSnapshot {
    if (!leavingRace || this.beforeNearbyTrack === undefined) return state
    const restored = { ...state, currentTrack: this.beforeNearbyTrack }
    this.beforeNearbyTrack = undefined
    return restored
  }
}
