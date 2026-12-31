import { driftPlayerId } from '@/application/race/driftAccess'
import { playgroundAuthor } from '@/application/playground/access'
import { claimableDriverLevels } from '@/domain/progression/driverXp'
import { PAINT_IDS } from '@/domain/progression/carPaint'
import { CAR_IDS } from '@/domain/carId'
import { equippedShopAppearance } from '@/domain/progression/shopEquipmentAppearance'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import type { PersonalSync } from './personalSync'
import type { CloudActivityQueue } from './cloudActivityQueue'
import type { CloudRewardQueue } from './cloudRewardQueue'
import type { CloudAccount, CloudProgress, CloudProgressPort, CloudSyncInfo, CloudSyncProgress } from './cloudProgress'
import type { LiveEventProgress } from '@/domain/progression/liveChallenge'
import type { QuestSnapshot } from './questService'
import { AutomaticCloudSync } from './automaticCloudSync'
import { CloudAccountSync, type CloudAccountSyncHistory } from './cloudAccountSync'
import { decodeWeeklyRewardSubmission } from '@/domain/progression/rewards'
import type { QuestEvent } from '@/domain/progression/quests'
import { CloudQuestFlow } from './cloudQuestFlow'
import { completedCupSubmission, type CircuitCup } from '@/application/race/circuitCup'
import { EventBus, type Unsubscribe } from '@/application/eventBus'
import type { AppCommand, AppSnapshot } from '@/application/appState'

interface CloudGameDependencies {
  readonly cloudProgress: CloudProgressPort | undefined
  readonly cloudActivityQueue: CloudActivityQueue | undefined
  readonly cloudRewardQueue: CloudRewardQueue | undefined
  readonly personalSync: Pick<PersonalSync, 'enabled' | 'sync'> & Partial<Pick<PersonalSync, 'needsSync' | 'diagnostics'>> | undefined
  readonly isOnline: (() => boolean) | undefined
  readonly now: () => number
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly isDestroyed: () => boolean
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
}

function selectedSeasonBackground(account: ReturnType<CloudProgressPort['snapshot']>) {
  const progress = account?.progress
  return progress?.backgroundAwards?.find(award => award.id === progress.selectedBackgroundId)
}

function seasonQuestPresentation(account: NonNullable<ReturnType<CloudProgressPort['snapshot']>>) {
  return {
    ...(account.progress?.seasonPasses ? { seasonPasses: account.progress.seasonPasses } : {}),
    ...(account.currentSeason ? { currentSeason: account.currentSeason } : {}),
    ...(account.progress?.backgroundAwards ? { backgroundAwards: account.progress.backgroundAwards } : {}),
    ...(account.progress?.selectedBackgroundId === undefined ? {} : { selectedBackgroundId: account.progress.selectedBackgroundId }),
  }
}

export class CloudGameCoordinator {
  private raceAppearanceCache: { owner: string; progress: CloudProgress; appearances: NonNullable<AppSnapshot['raceShopAppearances']> } | undefined
  private readonly cloudSyncEvents = new EventBus<void>()
  private cloudBusy = false
  private readonly automatic: AutomaticCloudSync
  private readonly accountSync: CloudAccountSync
  private readonly quests: CloudQuestFlow
  private liveEvents: { owner: string; epoch: number | undefined; events: readonly LiveEventProgress[] } | undefined
  private eventsError: { owner: string; epoch: number | undefined; message: string } | undefined
  private cloudError: string | null = null
  private personalSyncNotice: string | null = null

  constructor(private readonly dependencies: CloudGameDependencies) {
    this.accountSync = new CloudAccountSync({
      cloudActivityQueue: dependencies.cloudActivityQueue,
      cloudRewardQueue: dependencies.cloudRewardQueue,
      personalSync: dependencies.personalSync,
      now: dependencies.now,
      snapshot: dependencies.snapshot,
      canRunAutomaticSync: () => this.canRunAutomaticSync(),
      isActiveSignal: signal => this.automatic.isActiveSignal(signal),
      deferLibraryRetry: (error, owner) => this.automatic.deferAutomaticRetry(error, true, owner),
      deferCupFinalization: owner => this.automatic.deferCupFinalization(owner),
      queueWeeklyReward: cup => this.queueWeeklyReward(cup),
      setNotice: notice => { this.personalSyncNotice = notice },
    })
    this.quests = new CloudQuestFlow({
      snapshot: dependencies.snapshot,
      update: dependencies.update,
      isDestroyed: dependencies.isDestroyed,
      isForeground: () => this.automatic.foreground,
      economyAvailable: () => this.economyAvailable(),
      gameplayQuests: () => this.gameplayQuests(),
      hasCupPractice: () => this.hasCupPractice(),
      owner: () => dependencies.cloudProgress?.snapshot()?.userId,
      presentationScope: () => dependencies.cloudProgress?.rehearsalKey?.(),
      runCloudMutation: operation => this.runCloudMutation(operation),
    })
    this.automatic = new AutomaticCloudSync({
      owner: () => this.cloudOwner(),
      canQueue: () => Boolean(dependencies.cloudProgress?.snapshot() || dependencies.cloudProgress?.canRestore?.()),
      isDestroyed: dependencies.isDestroyed,
      isOnline: () => dependencies.isOnline?.() ?? true,
      isIdleHome: () => this.state.mode === 'home' && this.state.overlay.type === 'none',
      isBusy: () => this.cloudBusy,
      publish: () => this.cloudSyncEvents.publish(),
      run: operation => this.runCloudMutation(operation, true),
      synchronize: (cloud, signal, reuseFresh) => this.accountSync.synchronizeAccount(cloud, false, signal, { report: undefined, accountOnly: false, reuseFresh }),
    })
  }

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  get busy(): boolean { return this.cloudBusy }

  clearError(): void { this.cloudError = null }

  destroy(): void {
    this.automatic.destroy()
    this.cloudSyncEvents.clear()
  }

  pauseIfIneligible(): void {
    if (!this.canRunAutomaticSync()) this.pauseAutomaticSync()
  }

  scheduleFollowupAfterTransition(state: AppSnapshot, enteringHome: boolean, requestFollowup: () => void): void {
    if (this.automatic.pending && state.mode === 'home' && state.overlay.type === 'none') {
      queueMicrotask(() => this.automatic.drainStartupFollowup())
    } else if (enteringHome && this.shouldRequestLifecycleFollowup()) {
      queueMicrotask(() => { if (!this.dependencies.isDestroyed()) requestFollowup() })
    }
  }

  dispatchQuests(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-quest-period':
        if (this.state.overlay.type === 'quests') {
          this.dependencies.update({ ...this.state, overlay: { type: 'quests', period: command.period }, notice: null })
        }
        break
      case 'refresh-cloud-gameplay':
        if (this.state.mode === 'home') this.refreshCloudGameplay()
        break
      case 'claim-cloud-quests':
        if (this.canClaimQuests()) this.quests.claimCloudQuests(command.claims, command.period)
        break
      case 'claim-live-event':
        if (this.canClaimQuests()) this.claimLiveEvent(command.eventId)
        break
      case 'claim-quest':
        if (this.canClaimQuests()) this.quests.claimCloudQuests([command.claim], command.claim.period)
        break
      case 'open-account-welcome':
        if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
          this.dependencies.update({ ...this.state, overlay: { type: 'account-welcome' }, notice: null })
        }
        break
      case 'open-promotion':
      case 'open-forge-pass':
        this.openCampaign(command)
        break
      case 'open-quests':
        this.openQuests()
        break
      default:
        return false
    }
    return true
  }

  dispatchCareer(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-career':
        this.openCareer()
        break
      case 'select-career-tab':
        if (this.state.overlay.type === 'career') this.dependencies.update({ ...this.state,
          overlay: { ...this.state.overlay, tab: command.tab }, careerRedemption: undefined })
        break
      case 'claim-driver-level':
        this.claimCareerReward(command.level)
        break
      case 'refresh-career':
        if (this.state.overlay.type === 'career') this.refreshCloudGameplay()
        break
      case 'dismiss-career-reward':
        if (this.state.overlay.type === 'career') this.dependencies.update({ ...this.state, careerRedemption: undefined })
        break
      default: return false
    }
    return true
  }

  private openCareer(): void {
    const account = this.dependencies.cloudProgress?.snapshot()
    if (this.state.mode !== 'home' || !account?.progress?.driverProgress) return
    this.dependencies.update({ ...this.state, overlay: { type: 'career', owner: account.userId, tab: 'rewards' },
      careerRedemption: undefined, notice: null })
    this.refreshCloudGameplay()
  }

  private claimCareerReward(level: number): void {
    const overlay = this.state.overlay
    const career = this.state.career
    if (overlay.type !== 'career' || !career || career.readOnly || career.owner !== overlay.owner ||
        !claimableDriverLevels(career.progress).includes(level)) return
    this.runCloudMutation(async cloud => {
      const owner = cloud.snapshot()?.userId
      const epoch = cloud.accountEpoch?.()
      if (!cloud.claimDriverLevel || owner !== overlay.owner) throw new Error('Career rewards unavailable.')
      const result = await cloud.claimDriverLevel(level)
      const receipt = result.transaction
      if (result.userId !== owner || receipt?.type !== 'driver-level-reward' || receipt.sourceId !== `driver:level:${level}` ||
          !result.progress?.driverProgress?.claimedLevels?.includes(level)) throw new Error('Invalid career reward receipt.')
      if (this.dependencies.isDestroyed() || cloud.snapshot()?.userId !== owner ||
          cloud.accountEpoch?.() !== epoch || this.state.overlay.type !== 'career' ||
          this.state.overlay.owner !== owner) return
      const paints = PAINT_IDS.flatMap(color => {
        const count = receipt.delta[color] ?? 0
        return count > 0 ? [{ color, count }] : []
      })
      this.dependencies.update({ ...this.state, careerRedemption: { owner, level, paints } })
    })
  }

  private canClaimQuests(): boolean {
    return this.state.overlay.type === 'quests' && this.economyAvailable()
  }

  private openCampaign(command: Extract<AppCommand, { type: 'open-promotion' | 'open-forge-pass' }>): void {
    const account = this.dependencies.cloudProgress?.snapshot()
    if (account?.accountKind !== 'registered' || this.state.mode !== 'home' || !this.economyAvailable()) return
    const owner = account.userId
    const current = this.state.overlay
    if (command.type === 'open-promotion') {
      if (current.type !== 'none' || command.owner !== owner) return
      this.dependencies.update({ ...this.state, overlay: { type: 'promotion', owner, campaign: command.campaign } })
    } else if (current.type === 'none' || (current.type === 'promotion' && current.owner === owner)) {
      this.dependencies.update({ ...this.state, overlay: { type: 'forge-pass', owner } })
    }
  }

  private openQuests(): void {
    if (this.state.mode !== 'home' || !this.economyAvailable()) return
    this.dependencies.update({ ...this.state, overlay: { type: 'quests' }, notice: null })
    this.refreshCloudGameplay()
  }

  private async loadLiveEvents(cloud: CloudProgressPort): Promise<void> {
    const owner = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    if (!owner || !cloud.liveEvents) return
    this.eventsError = undefined
    try {
      const events = await cloud.liveEvents()
      if (cloud.snapshot()?.userId === owner && cloud.accountEpoch?.() === epoch) this.liveEvents = { owner, epoch, events }
    } catch (error) {
      if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) return
      this.liveEvents = undefined
      this.eventsError = { owner, epoch, message: error instanceof Error ? error.message : 'Live events unavailable.' }
    }
  }

  private claimLiveEvent(eventId: string): void {
    this.runCloudMutation(async cloud => {
      const owner = cloud.snapshot()?.userId
      const epoch = cloud.accountEpoch?.()
      if (!owner || !cloud.claimLiveEvent) throw new Error('Live event rewards unavailable.')
      const { event, transaction } = await cloud.claimLiveEvent(eventId)
      if (this.dependencies.isDestroyed() || cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) return
      const cached = this.liveEvents
      if (cached?.owner === owner && cached.epoch === epoch) {
        const events = event
          ? cached.events.map(item => item.id === eventId ? event : item)
          : cached.events.filter(item => item.id !== eventId)
        this.liveEvents = { ...cached, events }
      }
      if (this.state.overlay.type === 'quests') {
        const receipt = PAINT_IDS.flatMap(color => {
          const count = transaction.delta[color] ?? 0
          return count > 0 ? [{ color, count }] : []
        })
        this.dependencies.update({ ...this.state, questRedemption: receipt, questRedemptionSource: 'live' })
      }
    })
  }

  hasCupPractice(): boolean {
    return this.economyAvailable() && this.dependencies.cloudProgress?.snapshot()?.cupPracticeAllowed === true
  }

  economyAvailable(): boolean {
    const cloud = this.dependencies.cloudProgress
    return (this.dependencies.isOnline?.() ?? true) && Boolean(cloud?.snapshot()?.progress) && !cloud?.requiresReconnect?.()
  }

  /** Offline gameplay remains available; only the reward economy is disabled. */
  activityScope(): string {
    const cloud = this.dependencies.cloudProgress
    const runId = cloud?.rehearsalKey?.()
    return JSON.stringify([cloud?.snapshot()?.userId, cloud?.accountEpoch?.(), runId])
  }

  recordQuestActivity(event: QuestEvent): void {
    if (!this.economyAvailable()) return
    const cloud = this.dependencies.cloudProgress
    const runId = cloud?.rehearsalKey?.()
    const owner = cloud?.snapshot()?.userId
    if (owner && this.dependencies.cloudActivityQueue && cloud?.recordActivity) {
      try { this.dependencies.cloudActivityQueue.enqueue(owner, this.dependencies.now(), event, runId) }
      catch (error) { this.cloudError = error instanceof Error ? error.message : 'Could not save cloud activity.' }
    }
  }

  private usesCloudProgress(): boolean {
    const cloud = this.dependencies.cloudProgress
    return (this.dependencies.isOnline?.() ?? true) && Boolean(cloud?.snapshot()?.progress || cloud?.canRestore?.())
  }

  gameplayQuests(): QuestSnapshot | undefined {
    if (!this.economyAvailable()) return undefined
    const cloud = this.dependencies.cloudProgress
    const account = cloud?.snapshot()
    const progress = account?.progress
    if (!account || !progress) return undefined
    return { source: 'cloud', ...this.liveEventPresentation(cloud, account.userId),
      ...(account.accountKind ? { accountKind: account.accountKind } : {}),
      ledger: progress.ledger, ...(progress.shop ? { shop: progress.shop } : {}), featuredPaintCar: progress.featuredPaintCar ?? null, readOnly: this.cloudBusy || Boolean(this.cloudError),
      ...(progress.profileAvatarId === undefined ? {} : { profileAvatarId: progress.profileAvatarId }),
      ownedOutfits: progress.ownedOutfits, equippedOutfits: progress.equippedOutfits,
      ...(progress.studioSkins ? { studioSkins: progress.studioSkins } : {}),
      ...(progress.vintageSkin === undefined ? {} : { vintageSkin: progress.vintageSkin }),
      ...(progress.monsterTruckSkin === undefined ? {} : { monsterTruckSkin: progress.monsterTruckSkin }),
      ...(progress.sleighSkin === undefined ? {} : { sleighSkin: progress.sleighSkin }),
      ...(progress.forgePass ? { forgePass: progress.forgePass } : {}),
      ...seasonQuestPresentation(account),
      ...(progress.racerCards ? { racerCards: progress.racerCards } : {}),
      ...(progress.avatarRewards ? { avatarRewards: progress.avatarRewards } : {}),
      error: this.cloudError ?? (this.cloudBusy ? 'Synchronizing cloud inventory…' : null) }
  }

  /** Use the last confirmed appearance during network loss while the same account is attached. */
  raceShopAppearances(): AppSnapshot['raceShopAppearances'] {
    const account = this.dependencies.cloudProgress?.snapshot()
    const progress = account?.rehearsal || account?.authOnly ? undefined : account?.progress
    if (!account || !progress?.shop) {
      this.raceAppearanceCache = undefined
      return undefined
    }
    const cached = this.raceAppearanceCache
    if (cached?.owner === account.userId && cached.progress === progress) return cached.appearances
    const entries = CAR_IDS.map(car => [car, equippedShopAppearance({ car, garage: progress.ledger.paintGarage,
      skin: equippedVehicleSkin(progress, car), wallet: progress.shop })] as const)
    const appearances = Object.fromEntries(entries) as NonNullable<AppSnapshot['raceShopAppearances']>
    this.raceAppearanceCache = { owner: account.userId, progress, appearances }
    return appearances
  }

  private liveEventPresentation(cloud: CloudProgressPort | undefined, owner: string): Pick<QuestSnapshot, 'liveEvents' | 'eventsLoading' | 'eventsError'> {
    const epoch = cloud?.accountEpoch?.()
    const cached = this.liveEvents
    const events = cached && cached.owner === owner && cached.epoch === epoch ? cached.events : undefined
    const failure = this.eventsError
    const eventsError = failure?.owner === owner && failure.epoch === epoch ? failure.message : null
    const inQuests = this.dependencies.snapshot()?.overlay.type === 'quests'
    return { ...(events ? { liveEvents: events } : {}),
      ...(inQuests && cloud?.liveEvents ? { eventsLoading: this.cloudBusy && !events, eventsError } : {}) }
  }

  subscribeCloudSync(listener: () => void): Unsubscribe {
    return this.cloudSyncEvents.subscribe(listener)
  }

  private setCloudBusy(busy: boolean): void {
    this.cloudBusy = busy
    this.cloudSyncEvents.publish()
  }

  queueWeeklyReward(cup: CircuitCup): void {
    const cloud = this.dependencies.cloudProgress
    if (cloud?.rehearsalKey?.() || !cup.rewardOwner || cloud?.snapshot()?.userId !== cup.rewardOwner ||
        cup.completedAt === undefined || !this.dependencies.cloudRewardQueue) return
    const submission = decodeWeeklyRewardSubmission({ run: completedCupSubmission(cup), completedAt: cup.completedAt })
    if (submission) this.dependencies.cloudRewardQueue.enqueue(cup.rewardOwner, submission)
  }

  cloudSyncInfo(): CloudSyncInfo {
    const cloud = this.dependencies.cloudProgress
    const owner = cloud?.snapshot()?.userId ?? cloud?.rememberedUserId?.() ?? undefined
    const history = this.accountSync.historyFor(owner)
    const queues = this.pendingCloudQueueCounts(owner)
    return this.createCloudSyncInfo(owner, history, queues)
  }

  private createCloudSyncInfo(
    owner: string | undefined,
    history: CloudAccountSyncHistory | undefined,
    queues: ReturnType<CloudGameCoordinator['pendingCloudQueueCounts']>,
  ): CloudSyncInfo {
    const { lastAttempt, lastSuccess, lastError, lastResult, phase, errorPhase, phaseDurationsMs, lastPause } = history ?? {
      lastAttempt: null, lastSuccess: null, lastError: null, lastResult: null,
      phase: null, errorPhase: null, phaseDurationsMs: {}, lastPause: null,
    }
    return {
      enabled: this.dependencies.personalSync?.enabled() ?? false,
      busy: this.cloudBusy,
      lastAttempt,
      lastSuccess,
      lastError: queues.queueError ?? lastError ?? (owner ? this.cloudError : null),
      lastResult,
      pendingActivities: queues.pendingActivities,
      pendingRewards: queues.pendingRewards,
      rewardIntegrity: this.accountSync.rewardIntegrityFor(owner),
      startupFollowupPending: this.automatic.pendingFor(owner),
      nextRetryAt: this.automatic.retryAtFor(owner),
      phase,
      errorPhase,
      phaseDurationsMs,
      personalSyncDiagnostics: this.dependencies.personalSync?.diagnostics?.(owner) ?? null,
      lastPause: lastPause ?? null,
    }
  }

  private pendingCloudQueueCounts(owner: string | undefined): {
    readonly pendingActivities: number | null
    readonly pendingRewards: number | null
    readonly queueError: string | null
  } {
    if (!owner) return { pendingActivities: null, pendingRewards: null, queueError: null }
    try {
      return {
        pendingActivities: this.dependencies.cloudActivityQueue?.pendingCount(owner, this.dependencies.cloudProgress?.rehearsalKey?.()) ?? null,
        pendingRewards: this.dependencies.cloudRewardQueue?.pendingCount(owner) ?? null,
        queueError: null,
      }
    } catch (error) {
      return {
        pendingActivities: null,
        pendingRewards: null,
        queueError: error instanceof Error ? error.message : 'Pending activity storage unavailable.',
      }
    }
  }

  async syncStartupCloud(signal: AbortSignal, report: CloudSyncProgress): Promise<void> {
    const cloud = this.dependencies.cloudProgress
    if (!cloud?.canRestore?.() || this.state.mode !== 'home' || this.state.overlay.type !== 'none' || this.cloudBusy) return
    this.setCloudBusy(true)
    try {
      await this.accountSync.synchronizeAccount(cloud, false, signal, { report, accountOnly: true })
      this.cloudError = null
    } catch (error) {
      this.personalSyncNotice = error instanceof Error ? error.message : 'Startup cloud synchronization failed.'
      this.automatic.rememberStartupRetry(error)
      throw error
    } finally {
      this.setCloudBusy(false)
      if (!this.dependencies.isDestroyed() && this.state.mode === 'home' && this.state.overlay.type === 'none') {
        this.dependencies.update({ ...this.state, ...this.dependencies.librarySnapshot() })
      }
      this.automatic.drainStartupFollowup()
    }
  }


  setCloudForeground(active: boolean): void { this.automatic.setCloudForeground(active) }

  canRunAutomaticSync(): boolean { return this.automatic.canRunAutomaticSync() }

  pauseAutomaticSync(): void { this.automatic.pauseAutomaticSync() }

  queueAutomaticSync(reuseFresh: boolean): void { this.automatic.queueAutomaticSync(reuseFresh) }

  requestLifecycleFollowup(): void {
    const owner = this.cloudOwner()
    if (this.automatic.pendingFor(owner)) {
      this.automatic.drainStartupFollowup()
      return
    }
    if (this.automatic.activeFor(owner)) return
    if (this.shouldRequestLifecycleFollowup()) this.queueAutomaticSync(true)
  }

  cloudOwner(): string | undefined {
    const cloud = this.dependencies.cloudProgress
    return cloud?.snapshot()?.userId ?? cloud?.rememberedUserId?.() ?? undefined
  }


  async syncPersonalData(recoverMissing = false): Promise<string> {
    const cloud = this.dependencies.cloudProgress
    if (!cloud || this.state.mode !== 'home') throw new Error('Return home before synchronizing device data.')
    if (this.cloudBusy) throw new Error('Synchronization already in progress.')
    if (this.automatic.isWaiting()) {
      throw new Error('Cloud synchronization is waiting to retry. Try again shortly.')
    }
    this.setCloudBusy(true)
    try {
      if (recoverMissing) {
        if (!this.dependencies.personalSync) throw new Error('Cloud recovery unavailable.')
        return await this.dependencies.personalSync.sync(true, true)
      }
      const result = await this.accountSync.synchronizeAccount(cloud, true)
      this.cloudError = null
      return result
    } finally { this.setCloudBusy(false); this.automatic.drainStartupFollowup() }
  }

  refreshCloudGameplay(reuseFresh = false): void {
    if (!(this.dependencies.isOnline?.() ?? true) || !this.automatic.foreground ||
        (!this.dependencies.cloudProgress?.snapshot() && !this.dependencies.cloudProgress?.canRestore?.())) return
    if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
      this.queueAutomaticSync(reuseFresh)
      return
    }
    // Navigation may refresh inventory, but never bypass a server retry hint.
    if (this.automatic.isWaiting()) return
    this.runCloudMutation(async cloud => {
      await this.accountSync.synchronizeAccount(cloud, false, undefined, { report: undefined, accountOnly: false, reuseFresh })
      if (this.state.overlay.type === 'quests') await this.loadLiveEvents(cloud)
    }, true)
  }

  /** Save only selections owned by the currently connected account. */
  selectSeasonBackground(backgroundId: string | null): Promise<void> {
    const cloud = this.dependencies.cloudProgress
    const account = cloud?.snapshot()
    const epoch = cloud?.accountEpoch?.()
    if (!account?.progress || !this.economyAvailable() || this.cloudBusy ||
        (backgroundId !== null && !account.progress.backgroundAwards?.some(award => award.id === backgroundId))) {
      return Promise.reject(new Error('Season background is unavailable.'))
    }
    if ((account.progress.selectedBackgroundId ?? null) === backgroundId) return Promise.resolve()
    this.clearError()
    return new Promise((resolve, reject) => {
      let confirmed = false
      const started = this.runCloudMutation(async service => {
        if (service.snapshot()?.userId !== account.userId || service.accountEpoch?.() !== epoch ||
            !service.equipSeasonBackground) throw new Error('Account or background selection changed.')
        const result = await service.equipSeasonBackground(backgroundId)
        if (result.userId !== account.userId || service.accountEpoch?.() !== epoch ||
            result.progress?.selectedBackgroundId !== backgroundId) throw new Error('Season background selection was not confirmed.')
        confirmed = true
      }, false, () => {
        if (cloud?.snapshot()?.userId !== account.userId || cloud.accountEpoch?.() !== epoch) {
          reject(new Error('Account changed.'))
          return
        }
        if (confirmed) resolve()
        else reject(new Error(this.cloudError ?? 'Season background selection could not be saved.'))
      })
      if (!started) reject(new Error('Connect to your account to save your background.'))
    })
  }

  runCloudMutation(operation: (cloud: CloudProgressPort) => Promise<void>, read = false, settled?: () => void): boolean {
    const cloud = this.dependencies.cloudProgress
    if (!cloud || !(this.dependencies.isOnline?.() ?? true) || this.cloudBusy || (!read && (!this.economyAvailable() || this.cloudError))) return false
    const owner = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    this.cloudError = null
    this.personalSyncNotice = null
    this.setCloudBusy(true)
    this.dependencies.update({ ...this.state, notice: null })
    // Do not open Google UI from a gameplay write or retry an ambiguous mutation.
    const perform = async () => {
      if (!read && cloud.needsCredentialRenewal?.()) {
        const account = await cloud.refresh(undefined, false)
        if (this.dependencies.isDestroyed() || account.userId !== owner) throw new Error('Account changed.')
      }
      if (!this.dependencies.isDestroyed()) await operation(cloud)
    }
    void perform().catch((error: unknown) => {
      const currentOwner = cloud.snapshot()?.userId
      if (owner && (currentOwner !== owner || cloud.accountEpoch?.() !== epoch)) return
      this.cloudError = error instanceof Error ? error.message : 'Cloud inventory request failed.'
    }).finally(() => {
      this.setCloudBusy(false)
      settled?.()
      if (!this.dependencies.isDestroyed() && this.state.mode === 'home' && this.state.overlay.type !== 'options') this.dependencies.update({ ...this.state, ...(this.dependencies.personalSync ? this.dependencies.librarySnapshot() : {}), notice: this.cloudError ?? this.personalSyncNotice })
      this.automatic.drainStartupFollowup()
    })
    return true
  }

  private careerPresentation(account: CloudAccount | undefined) {
    const progress = account?.progress?.driverProgress
    return account && progress ? { owner: account.userId, progress,
      readOnly: !this.economyAvailable() || this.cloudBusy || Boolean(this.cloudError),
      error: this.cloudError } : undefined
  }

  attachQuestPresentation(state: AppSnapshot): AppSnapshot {
    const next = this.quests.attachQuestPresentation(state)
    const account = this.dependencies.cloudProgress?.snapshot()
    const career = this.careerPresentation(account)
    const owner = career?.owner
    const invalidOverlay = next.overlay.type === 'career' ? next.overlay.owner !== owner :
      this.invalidCampaign(next)
    const avatarOwner = this.cloudOwner()
    const { profileAvatarAccount: _oldAvatarOwner, selectedSeasonBackground: _oldBackground, ...withoutAvatarOwner } = next
    const background = selectedSeasonBackground(account)
    const projected: AppSnapshot = { ...withoutAvatarOwner, driftAvailable: driftPlayerId(account) ? true : undefined,
      playgroundAuthor: playgroundAuthor(account), ...(avatarOwner ? { profileAvatarAccount: avatarOwner } : {}),
      ...(background ? { selectedSeasonBackground: background } : {}), career,
      raceShopAppearances: this.raceShopAppearances(), ...(invalidOverlay ? { overlay: { type: 'none' as const } } : {}),
      careerRedemption: next.overlay.type === 'career' && next.careerRedemption?.owner === owner
        ? next.careerRedemption : undefined }
    return projected
  }

  private invalidCampaign({ overlay, quests }: AppSnapshot): boolean {
    if (overlay.type !== 'promotion' && overlay.type !== 'forge-pass') return false
    const account = this.dependencies.cloudProgress?.snapshot()
    return !quests || account?.accountKind !== 'registered' || overlay.owner !== account.userId
  }

  private shouldRequestLifecycleFollowup(): boolean {
    const { cloudProgress: cloud, personalSync } = this.dependencies
    if (!cloud || !this.usesCloudProgress()) return false
    if (cloud.needsRefresh?.() !== false || !this.accountSync.hasFreshAccountSync(cloud)) return true
    const owner = this.cloudOwner()
    if (this.hasPendingCloudWork(owner)) return true
    if (!personalSync?.enabled()) return false
    // Unknown library adapters retain the original conservative scheduling policy.
    return personalSync.needsSync?.() !== false || !this.accountSync.hasFreshLibrarySync(owner)
  }

  private hasPendingCloudWork(owner: string | undefined): boolean {
    const queues = this.pendingCloudQueueCounts(owner)
    return Boolean(queues.queueError || (queues.pendingActivities ?? 0) > 0 || (queues.pendingRewards ?? 0) > 0)
  }
}
