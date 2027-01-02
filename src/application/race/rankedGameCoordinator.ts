import type { RankedRecovery } from '@/application/progression/rankedProofDelivery'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { MarketplaceRaceCandidate } from '@/application/library/trackLibraryTransactions'
import type { RaceSessionPort, RaceSessionSnapshot } from './raceSession'
import { RankedRaceFlow, type RankedRunStatus } from './rankedRaceFlow'

interface RankedGameDependencies {
  readonly cloudProgress: CloudProgressPort | undefined
  readonly recovery?: RankedRecovery
  readonly raceSession: RaceSessionPort
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly isDestroyed: () => boolean
}

/** Own the account-bound marketplace candidate and ranked proof lifecycle. */
export class RankedGameCoordinator {
  private readonly rankedFlow: RankedRaceFlow | undefined
  private rankedCandidate: MarketplaceRaceCandidate | undefined

  constructor(private readonly dependencies: RankedGameDependencies) {
    const cloud = dependencies.cloudProgress
    this.rankedFlow = cloud ? new RankedRaceFlow(cloud, dependencies.raceSession, status => this.onRankedStatus(status), dependencies.recovery) : undefined
  }

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  setCandidate(candidate: MarketplaceRaceCandidate | undefined): void {
    this.rankedCandidate = candidate
  }

  observe(snapshot: RaceSessionSnapshot): void {
    this.rankedFlow?.observe(snapshot)
  }

  retryPending(): void { this.rankedFlow?.retryPending() }

  destroy(): void { this.rankedFlow?.destroy() }

  cancel(): void {
    this.rankedFlow?.cancel(false)
  }

  dispatch(command: AppCommand): boolean {
    if (command.type === 'start-ranked-race') { void this.startRankedRace(); return true }
    if (command.type !== 'submit-ranked-race') return false
    if (this.state.mode === 'race' && this.state.overlay.type === 'results') void this.rankedFlow?.submit()
    return true
  }

  private rankedSetupAvailable(state: AppSnapshot): boolean {
    const candidate = this.rankedCandidate
    const cloud = this.dependencies.cloudProgress
    const account = cloud?.snapshot()
    return Boolean(candidate && this.rankedFlow && cloud?.issueRankedRace && cloud.submitRankedRace &&
      this.dependencies.raceSession.startProofCapture && this.dependencies.raceSession.proofCaptureResult &&
      state.mode === 'home' && state.overlay.type === 'race-setup' && !state.cup &&
      state.currentTrack?.id === candidate.localId && account?.rankedRacingAllowed &&
      account.userId === candidate.owner && cloud.accountEpoch?.() === candidate.epoch)
  }

  private async startRankedRace(): Promise<void> {
    const candidate = this.rankedCandidate
    const track = this.state.currentTrack
    const flow = this.rankedFlow
    if (!candidate || !track || !flow || !this.rankedSetupAvailable(this.state) || flow.snapshot().kind === 'issuing') return
    const car = this.state.preferences.car
    const current = () => !this.dependencies.isDestroyed() && this.rankedCandidate === candidate &&
      this.state.currentTrack === track && this.state.preferences.car === car && this.rankedSetupAvailable(this.state)
    try {
      await flow.begin(track, candidate.publication, car, current)
    } catch (error) {
      if (current()) this.dependencies.update({ ...this.state, notice: error instanceof Error ? error.message : 'Ranked race unavailable.' })
    }
  }

  private onRankedStatus(status: RankedRunStatus): void {
    if (this.dependencies.isDestroyed()) return
    if (status.kind === 'running') {
      this.dependencies.update({ ...this.state, mode: 'race', paused: false, overlay: { type: 'none' }, newTimeMedal: null, notice: null })
    } else this.dependencies.update(this.state)
  }

  private inSetupContext(state: AppSnapshot): boolean {
    const overlay = state.overlay
    return state.mode === 'home' && (overlay.type === 'race-setup' ||
      ((overlay.type === 'garage' || overlay.type === 'options') && overlay.returnTo === 'race-setup') ||
      (overlay.type === 'player-name' && overlay.returnTo?.returnTo === 'race-setup'))
  }

  presentation(state: AppSnapshot): AppSnapshot {
    const flow = this.rankedFlow
    // The temporary circuit does not replace an imported course's Race Setup context.
    if (!flow || state.shopTrial) return state
    if (!this.inSetupContext(state) || state.currentTrack?.id !== this.rankedCandidate?.localId) this.rankedCandidate = undefined
    const available = this.rankedSetupAvailable(state)
    const status = flow.snapshot()
    if (!flow.currentRunAvailable() || (state.mode !== 'race' &&
      (!available || (status.kind !== 'issuing' && status.kind !== 'failed' && status.kind !== 'idle')))) flow.cancel(false)
    const rankedRun = flow.snapshot()
    return { ...state, rankedSetupAvailable: available, rankedRun: rankedRun.kind === 'idle' ? undefined : rankedRun }
  }
}
