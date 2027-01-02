import type { FeedbackPort } from '@/application/ports/feedback'
import type { AppCommand, AppSnapshot, CupRivalChoice } from '@/application/appState'
import { arcadeVerificationPending } from '@/application/playground/arcadeVerification'
import type { Preferences, PreferencesStore } from '@/application/ports/storage'
import { nearbyGarageAvailable, nearbyGarageDiscipline } from '@/application/multiplayer/nearbyGaragePolicy'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { garageDiscipline, garagePreferences } from './garageTuning'
import { createPlayerBuilds } from '@/domain/race/playerStatAllocation'
import { cupAllowsTuning, isVerifiedCup, type CupSnapshot } from '@/domain/race/weeklyCupConfiguration'
import { carSwapAvailable, garagePauseAvailable, garageRematchAvailable, retuneRaceSetup, updateRaceAgainSelection } from '@/application/race/raceSetup'
import { retainRaceSetupReturn } from '@/application/race/trackSelectionPolicy'

interface GarageFlowDependencies {
  readonly driftOwner?: () => string | undefined
  readonly feedback?: Pick<FeedbackPort, 'handle'> | undefined
  readonly raceSession: RaceSessionPort
  readonly preferencesStore: PreferencesStore
  readonly cloud: Pick<CloudGameCoordinator, 'refreshCloudGameplay' | 'economyAvailable' | 'runCloudMutation'>
  readonly nearbyActive: () => boolean
  readonly nearby: Pick<NearbyRace, 'snapshot'> | undefined
  readonly rememberRace: () => void
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
}

/** Owns customization, build persistence and the garage rematch. */
export class GarageFlow {
  constructor(private readonly dependencies: GarageFlowDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private openGarage(command: Extract<AppCommand, { type: 'open-garage' }>): void {
    if (command.returnTo === 'cup') {
      this.openWeeklyCupGarage(command.choice)
      return
    }
    if (command.returnTo === 'results' || command.returnTo === 'pause') {
      this.openRaceGarage(command.returnTo)
      return
    }
    if (command.returnTo === 'nearby') {
      this.openNearbyGarage(command.restoreTab)
      return
    }
    if (command.returnTo === 'arcade') {
      this.openArcadeGarage(command)
      return
    }
    if (this.canOpenGarage(command.returnTo)) {
      const car = command.returnTo === 'race-setup' ? this.setupCar() : undefined
      this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: command.returnTo,
        ...(car ? { car } : {}),
        ...(command.returnTo === 'race-setup' && command.restoreTab ? { restoreTab: command.restoreTab } : {}),
        ...retainRaceSetupReturn(this.state.overlay, command.returnTo) }, notice: null })
      this.dependencies.cloud.refreshCloudGameplay()
    }
  }

  private setupCar() {
    const { raceAgainSelection, currentTrack } = this.state
    return raceAgainSelection?.trackId === currentTrack?.id ? raceAgainSelection?.choices.car : undefined
  }

  private openArcadeGarage({ car, restoreTab }: Extract<AppCommand, { type: 'open-garage'; returnTo: 'arcade' }>): void {
    const state = this.state
    const { overlay } = state
    if (state.mode !== 'home' || overlay.type !== 'arcade' || arcadeVerificationPending(overlay)) return
    this.dependencies.update({ ...state, overlay: { type: 'garage', returnTo: 'arcade', car, arcadeReturn: overlay,
      ...(restoreTab ? { restoreTab } : {}) }, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private openNearbyGarage(restoreTab?: 'paint'): void {
    const { overlay, preferences } = this.state
    const nearby = this.dependencies.nearby?.snapshot()
    if (overlay.type !== 'nearby' || overlay.confirmLeave || overlay.shareReturnTo || !nearby || !nearbyGarageAvailable(nearby)) return
    const car = nearby.phase === 'lobby' ? nearby.localCar : preferences.car
    const discipline = nearbyGarageDiscipline(nearby)
    this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: 'nearby', car,
      ...(discipline === 'drift' ? { nearbyDrift: true } : {}),
      ...(discipline === 'stock' ? { stockCup: true } : {}),
      ...(restoreTab ? { restoreTab } : {}) }, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private openWeeklyCupGarage(choice?: CupRivalChoice): void {
    const { mode, overlay, weeklyCupMenu, weeklyCupLoading } = this.state
    if (mode !== 'home' || overlay.type !== 'cup' || overlay.view !== 'weekly' || overlay.returnTo ||
        weeklyCupLoading || weeklyCupMenu?.status !== 'ready') return
    const { snapshot } = weeklyCupMenu.configuration
    this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: 'cup', car: snapshot.car,
      ...(overlay.preparation ? { preparation: { ...overlay.preparation, ...choice } } : {}),
      ...this.cupGarageMode(snapshot) }, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private cupGarageMode(snapshot: CupSnapshot): { stockCup?: true; tunedCup?: true } {
    if (cupAllowsTuning(snapshot)) return { tunedCup: true }
    return isVerifiedCup(snapshot) ? { stockCup: true } : {}
  }

  private openShop({ car, draft, exchange, driftDraft }: Extract<AppCommand, { type: 'open-shop' }>): void {
    const { overlay } = this.state
    if (this.canOpenGarage('home')) {
      this.dependencies.update({ ...this.state, overlay: { type: 'garage', shop: 'home', returnTo: 'home' }, notice: null })
      return
    }
    if (overlay.type !== 'garage' || overlay.shop || overlay.weeklyCup || !car || !draft) return
    if (overlay.returnTo !== 'home' && overlay.returnTo !== 'race-setup') return
    this.dependencies.update({ ...this.state, notice: null, overlay: {
      ...overlay, car, draft: createPlayerBuilds(draft), ...(driftDraft ? { driftDraft } : {}), shop: exchange ? 'collection' : 'paint',
    } })
  }

  private leaveStorefront(car?: Preferences['car']): boolean {
    const { overlay } = this.state
    if (overlay.type !== 'garage' || !overlay.shop) return false
    const { shop, restoreShop: _preview, ...garage } = overlay
    if (car) {
      this.dependencies.update({ ...this.state, overlay: { ...garage, car, restoreTab: 'paint' }, notice: null })
      this.dependencies.cloud.refreshCloudGameplay()
      return true
    }
    if (shop === 'home') return false
    this.dependencies.update({ ...this.state, overlay: { ...garage, restoreTab: shop }, notice: null })
    return true
  }

  dispatch(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-shop':
        this.openShop(command)
        return true
      case 'open-garage-appearance':
        return this.leaveStorefront(command.car)
      case 'close-overlay':
        return this.leaveStorefront()
      case 'open-garage':
        this.openGarage(command)
        return true
      case 'save-player-builds':
        this.saveBuilds(command)
        return true
      case 'swap-car-and-retry':
        this.swapCarAndRetry(command.car)
        return true
      case 'garage-race-again':
        if (this.canRetryFromGarage()) this.startGarageRematch(this.state.preferences)
        return true
      default:
        return this.dispatchGarageAction(command)
    }
  }

  private dispatchGarageAction(command: AppCommand): boolean {
    switch (command.type) {
      case 'convert-car-paint':
        if (this.canCustomizeGarage(command.car)) {
          this.dependencies.cloud.runCloudMutation(async cloud => {
            if (!cloud.convertPaint) throw new Error('Paint conversion unavailable.')
            await cloud.convertPaint(command.car, command.color, command.batches)
          })
        }
        break
      case 'select-car-paint':
        if (this.canCustomizeGarage(command.car)) {
          this.customize('paint', cloud => cloud.paint(command.car, command.paint))
        }
        break
      case 'open-racer-cards':
        this.openRacerCards()
        break
      case 'racer-card-revealed':
        this.dependencies.cloud.runCloudMutation(async cloud => { await cloud.acknowledgeRacerCard?.(command.week) })
        return true
      case 'select-cloud-outfit':
        if (this.canCustomizeGarage(command.car) || (this.state.overlay.type === 'racer-collection' && this.dependencies.cloud.economyAvailable())) {
          this.customize('garage-lock', cloud => cloud.equipOutfit(command.car, command.outfitId, command.revealWeek))
        }
        break
      default:
        return false
    }
    return true
  }

  private openRacerCards(): void {
    if (this.state.mode !== 'home' || this.state.overlay.type !== 'cup') return
    this.dependencies.update({ ...this.state, overlay: { type: 'racer-collection', returnTo: this.state.overlay }, notice: null })
    this.dependencies.cloud.runCloudMutation(async cloud => {
      if (!cloud.snapshot()?.progress) return
      await cloud.reconcileRewards?.()
      await cloud.refresh(undefined, false)
    }, true)
  }

  private customize(sound: 'paint' | 'garage-lock', operation: (cloud: CloudProgressPort) => Promise<unknown>): void {
    const origin = this.state.overlay
    let saved = false
    this.dependencies.cloud.runCloudMutation(async cloud => {
      await operation(cloud)
      saved = true
    }, false, () => {
      if (saved && this.state.overlay === origin) this.dependencies.feedback?.handle({ type: 'ui', emphasis: 'normal', sound })
    })
  }

  private swapCarAndRetry(car: Preferences['car']): void {
    if (this.state.overlay.type !== 'results' || !this.canTuneRace('results')) return
    const race = this.dependencies.raceSession.snapshot()
    if (!carSwapAvailable(race)) return
    this.startGarageRematch(this.state.preferences, car)
  }

  private editableGarage(command: Extract<AppCommand, { type: 'save-player-builds' }>) {
    const overlay = this.state.overlay
    if (overlay.type !== 'garage' || overlay.stockCup || overlay.shop) return
    const fixedCar = overlay.returnTo === 'cup' || overlay.returnTo === 'results'
    if (fixedCar && overlay.car !== command.car) return
    if (command.driftBuilds && (!garageDiscipline(this.state, overlay) || !this.dependencies.driftOwner?.())) return
    return { overlay, fixedCar }
  }

  private saveBuilds(command: Extract<AppCommand, { type: 'save-player-builds' }>): void {
    const target = this.editableGarage(command)
    if (!target) return
    const { overlay, fixedCar } = target
    let preferences: Preferences
    try {
      preferences = garagePreferences(this.state.preferences, command, fixedCar)
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TypeError)) throw error
      this.dependencies.update({ ...this.state, notice: 'Invalid tuning setup. Check the point limits.' })
      return
    }
    if (!this.dependencies.preferencesStore.save(preferences)) {
      this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: command.builds, car: command.car,
        ...(command.driftBuilds ? { driftDraft: { builds: command.driftBuilds, tab: 'drift' as const } } : {}) },
        notice: 'Garage builds could not be saved. Try again.' })
      return
    }
    const { draft: _race, driftDraft: _drift, ...savedOverlay } = overlay
    this.dependencies.update({ ...this.state, preferences, raceAgainSelection: this.afterGarageSave(overlay.returnTo, command.car),
      overlay: { ...savedOverlay, car: command.car }, notice: 'Garage builds saved.' })
  }

  private afterGarageSave(returnTo: Extract<AppSnapshot['overlay'], { type: 'garage' }>['returnTo'], car: Preferences['car']) {
    const selection = this.state.raceAgainSelection
    return returnTo === 'race-setup' && selection && selection.trackId === this.state.currentTrack?.id
      ? updateRaceAgainSelection(selection, { ...selection.choices, car }) : selection
  }

  private canOpenGarage(returnTo: 'home' | 'race-setup'): boolean {
    if (returnTo === 'home') return this.state.mode === 'home' && this.state.overlay.type === 'none'
    return this.state.overlay.type === 'race-setup'
  }

  private canCustomizeGarage(car: Preferences['car']): boolean {
    const { overlay } = this.state
    if (overlay.type !== 'garage') return false
    return (overlay.returnTo !== 'cup' || overlay.car === car) && this.dependencies.cloud.economyAvailable()
  }

  private canTuneRace(returnTo: 'pause' | 'results'): boolean {
    if (this.state.mode !== 'race' || this.state.cup || this.state.rankedRun || this.dependencies.nearbyActive()) return false
    const race = this.dependencies.raceSession.snapshot()
    return returnTo === 'pause' ? this.state.paused && garagePauseAvailable(race) : garageRematchAvailable(race)
  }

  private canRetryFromGarage(): boolean {
    const overlay = this.state.overlay
    return overlay.type === 'garage' && !overlay.draft &&
      (overlay.returnTo === 'pause' || overlay.returnTo === 'results') && this.canTuneRace(overlay.returnTo)
  }

  private openRaceGarage(returnTo: 'pause' | 'results'): void {
    if (this.state.overlay.type !== returnTo || !this.canTuneRace(returnTo)) return
    const race = this.dependencies.raceSession.snapshot()
    if (!race.setup) return
    this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo, car: race.setup.car }, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private startGarageRematch(preferences: Preferences, car?: Preferences['car']): void {
    const race = this.dependencies.raceSession.snapshot()
    if (!race.track || !race.setup) {
      this.dependencies.update({ ...this.state, preferences, notice: 'The previous race is no longer available.' })
      return
    }
    this.dependencies.raceSession.start(race.track, retuneRaceSetup(car === undefined ? race.setup : { ...race.setup, car }, preferences))
    this.dependencies.rememberRace()
    this.dependencies.update({ ...this.state, preferences, paused: false, newTimeMedal: null, overlay: { type: 'none' }, notice: null })
  }
}
