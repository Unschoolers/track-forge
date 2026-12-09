import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Preferences, PreferencesStore } from '@/application/ports/storage'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { createPlayerBuilds } from '@/domain/race/playerStatAllocation'
import { garageRematchAvailable, retuneRaceSetup } from '@/application/race/raceSetup'
import { retainRaceSetupReturn } from '@/application/race/trackSelectionPolicy'

interface GarageFlowDependencies {
  readonly raceSession: RaceSessionPort
  readonly preferencesStore: PreferencesStore
  readonly cloud: Pick<CloudGameCoordinator, 'refreshCloudGameplay' | 'economyAvailable' | 'runCloudMutation'>
  readonly nearbyActive: () => boolean
  readonly rememberRace: () => void
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
}

/** Owns customization, build persistence and the garage rematch. */
export class GarageFlow {
  constructor(private readonly dependencies: GarageFlowDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  dispatch(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-garage':
        if (command.returnTo === 'results') {
          this.openResultsGarage()
          break
        }
        if (this.canOpenGarage(command.returnTo)) {
          this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: command.returnTo, ...retainRaceSetupReturn(this.state.overlay, command.returnTo) }, notice: null })
          this.dependencies.cloud.refreshCloudGameplay()
        }
        break
      case 'save-player-builds':
        this.saveBuilds(command)
        break
      case 'garage-race-again':
        if (this.state.overlay.type === 'garage' && this.state.overlay.returnTo === 'results' && garageRematchAvailable(this.dependencies.raceSession.snapshot())) this.startGarageRematch(this.state.preferences)
        break
      case 'convert-car-paint':
        if (this.canCustomizeGarage()) {
          this.dependencies.cloud.runCloudMutation(async cloud => {
            if (!cloud.convertPaint) throw new Error('Paint conversion unavailable.')
            await cloud.convertPaint(command.car, command.color)
          })
        }
        break
      case 'select-car-paint':
        if (this.canCustomizeGarage()) {
          this.dependencies.cloud.runCloudMutation(async cloud => { await cloud.paint(command.car, command.paint) })
        }
        break
      case 'open-racer-cards':
        if (this.state.mode === 'home' && this.state.overlay.type === 'cup') {
          this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: 'cup', showCards: true }, notice: null })
          this.dependencies.cloud.runCloudMutation(async cloud => {
            if (!cloud.snapshot()?.progress) return
            await cloud.reconcileRewards?.()
            await cloud.refresh(undefined, false)
          }, true)
        }
        break
      case 'racer-card-revealed':
        this.dependencies.cloud.runCloudMutation(async cloud => { await cloud.acknowledgeRacerCard?.(command.week) })
        return true
      case 'select-cloud-outfit':
        if (this.canCustomizeGarage()) {
          this.dependencies.cloud.runCloudMutation(async cloud => { await cloud.equipOutfit(command.car, command.outfitId, command.revealWeek) })
        }
        break
      default:
        return false
    }
    return true
  }

  private saveBuilds(command: Extract<AppCommand, { type: 'save-player-builds' }>): void {
    const overlay = this.state.overlay
    if (overlay.type !== 'garage') return
    const builds = createPlayerBuilds(command.builds)
    const preferences = { ...this.state.preferences, playerBuilds: builds }
    if (!this.dependencies.preferencesStore.save(preferences)) {
      this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: builds, car: command.car },
        notice: 'Garage builds could not be saved. Try again.' })
      return
    }
    const { draft, ...savedOverlay } = overlay
    void draft
    this.dependencies.update({ ...this.state, preferences, overlay: { ...savedOverlay, car: command.car }, notice: 'Garage builds saved.' })
  }

  private canOpenGarage(returnTo: 'home' | 'race-setup'): boolean {
    if (returnTo === 'home') return this.state.mode === 'home' && this.state.overlay.type === 'none'
    return this.state.overlay.type === 'race-setup'
  }

  private canCustomizeGarage(): boolean {
    return this.state.overlay.type === 'garage' && this.dependencies.cloud.economyAvailable()
  }

  private openResultsGarage(): void {
    if (this.state.mode !== 'race' || this.state.overlay.type !== 'results' || this.state.cup || this.dependencies.nearbyActive()) return
    const race = this.dependencies.raceSession.snapshot()
    if (!garageRematchAvailable(race) || !race.setup) return
    this.dependencies.update({ ...this.state, overlay: { type: 'garage', returnTo: 'results', car: race.setup.car }, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private startGarageRematch(preferences: Preferences): void {
    const race = this.dependencies.raceSession.snapshot()
    if (!race.track || !race.setup) {
      this.dependencies.update({ ...this.state, preferences, notice: 'The previous race is no longer available.' })
      return
    }
    this.dependencies.raceSession.start(race.track, retuneRaceSetup(race.setup, preferences))
    this.dependencies.rememberRace()
    this.dependencies.update({ ...this.state, preferences, paused: false, newTimeMedal: null, overlay: { type: 'none' }, notice: null })
  }
}
