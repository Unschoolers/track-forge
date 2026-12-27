import type { FeedbackPort } from '@/application/ports/feedback'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Preferences, PreferencesStore } from '@/application/ports/storage'
import { nearbyGarageAvailable } from '@/application/multiplayer/nearbyGaragePolicy'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { createPlayerBuilds, DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { cupAllowsTuning, isVerifiedCup, type CupSnapshot } from '@/domain/race/weeklyCupConfiguration'
import { carSwapAvailable, garagePauseAvailable, garageRematchAvailable, retuneRaceSetup, updateRaceAgainSelection } from '@/application/race/raceSetup'
import { retainRaceSetupReturn } from '@/application/race/trackSelectionPolicy'

interface GarageFlowDependencies {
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
      this.openWeeklyCupGarage()
      return
    }
    if (command.returnTo === 'results' || command.returnTo === 'pause') {
      this.openRaceGarage(command.returnTo)
      return
    }
    if (command.returnTo === 'nearby') {
      this.openNearbyGarage()
      return
    }
    if (this.canOpenGarage(command.returnTo)) {
      const selection = this.state.raceAgainSelection
      const car = command.returnTo === 'race-setup' && selection?.trackId === this.state.currentTrack?.id
        ? selection?.choices.car : undefined
      this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: command.returnTo,
        ...(car ? { car } : {}),
        ...(command.returnTo === 'race-setup' && command.restoreTab ? { restoreTab: command.restoreTab } : {}),
        ...retainRaceSetupReturn(this.state.overlay, command.returnTo) }, notice: null })
      this.dependencies.cloud.refreshCloudGameplay()
    }
  }

  private openNearbyGarage(): void {
    const car = this.nearbyGarageCar()
    if (!car) return
    this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: 'nearby', car }, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private openWeeklyCupGarage(): void {
    const { mode, overlay, weeklyCupMenu, weeklyCupLoading } = this.state
    if (mode !== 'home' || overlay.type !== 'cup' || overlay.view !== 'weekly' || overlay.returnTo ||
        weeklyCupLoading || weeklyCupMenu?.status !== 'ready') return
    const { snapshot } = weeklyCupMenu.configuration
    this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: 'cup', car: snapshot.car,
      ...this.cupGarageMode(snapshot) }, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private cupGarageMode(snapshot: CupSnapshot): { stockCup?: true; tunedCup?: true } {
    if (cupAllowsTuning(snapshot)) return { tunedCup: true }
    return isVerifiedCup(snapshot) ? { stockCup: true } : {}
  }

  private openShop({ car, draft, exchange }: Extract<AppCommand, { type: 'open-shop' }>): void {
    const { overlay } = this.state
    if (this.canOpenGarage('home')) {
      this.dependencies.update({ ...this.state, overlay: { type: 'garage', shop: 'home', returnTo: 'home' }, notice: null })
      return
    }
    if (overlay.type !== 'garage' || overlay.shop || overlay.weeklyCup || !car || !draft) return
    if (overlay.returnTo !== 'home' && overlay.returnTo !== 'race-setup') return
    this.dependencies.update({ ...this.state, notice: null, overlay: {
      ...overlay, car, draft: createPlayerBuilds(draft), shop: exchange ? 'collection' : 'paint',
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

  private saveBuilds(command: Extract<AppCommand, { type: 'save-player-builds' }>): void {
    const overlay = this.state.overlay
    if (overlay.type !== 'garage' || overlay.stockCup) return
    const fixedCar = overlay.returnTo === 'cup'
    if (fixedCar && overlay.car !== command.car) return
    const builds = createPlayerBuilds(fixedCar
      ? { ...createPlayerBuilds(this.state.preferences.playerBuilds ?? DEFAULT_PLAYER_BUILDS), [command.car]: command.builds[command.car] }
      : command.builds)
    const preferences = { ...this.state.preferences, playerBuilds: builds }
    if (!this.dependencies.preferencesStore.save(preferences)) {
      this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: builds, car: command.car },
        notice: 'Garage builds could not be saved. Try again.' })
      return
    }
    const { draft, ...savedOverlay } = overlay
    void draft
    const selection = this.state.raceAgainSelection
    const rematch = overlay.returnTo === 'race-setup' && selection && selection.trackId === this.state.currentTrack?.id
      ? updateRaceAgainSelection(selection, { ...selection.choices, car: command.car }) : selection
    this.dependencies.update({ ...this.state, preferences, raceAgainSelection: rematch,
      overlay: { ...savedOverlay, car: command.car }, notice: 'Garage builds saved.' })
  }

  private nearbyGarageCar(): Preferences['car'] | undefined {
    const overlay = this.state.overlay
    const nearby = this.dependencies.nearby?.snapshot()
    if (overlay.type !== 'nearby' || overlay.confirmLeave || overlay.shareReturnTo || !nearby) return undefined
    if (!nearbyGarageAvailable(nearby)) return undefined
    return nearby.phase === 'lobby' ? nearby.localCar : this.state.preferences.car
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
