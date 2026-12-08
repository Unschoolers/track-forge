import type { PersonalSync } from './personalSync'
import type { CloudActivityQueue } from './cloudActivityQueue'
import type { CloudRewardQueue } from './cloudRewardQueue'
import type { CloudProgressPort, CloudSyncInfo, CloudSyncProgress } from './cloudProgress'
import type { QuestSnapshot } from './questService'
import { CloudHttpError } from './cloudHttp'
import { syncRetryAt } from './cloudSyncRetry'
import { decodeWeeklyRewardSubmission, type RewardIntegrity } from '@/domain/progression/rewards'
import { PAINT_IDS, type PaintReward } from '@/domain/progression/carPaint'
import { pendingQuestRewards, type QuestEvent, type QuestClaim, type QuestPeriod } from '@/domain/progression/quests'
import { completedCupSubmission, type CircuitCup } from '@/application/race/circuitCup'
import { EventBus, type Unsubscribe } from '@/application/eventBus'
import type { AppCommand, AppSnapshot } from '@/application/appState'

interface CloudGameDependencies {
  readonly cloudProgress: CloudProgressPort | undefined
  readonly cloudActivityQueue: CloudActivityQueue | undefined
  readonly cloudRewardQueue: CloudRewardQueue | undefined
  readonly personalSync: Pick<PersonalSync, 'enabled' | 'sync'> | undefined
  readonly isOnline: (() => boolean) | undefined
  readonly now: () => number
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly isDestroyed: () => boolean
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
}

/** A deliberate lifecycle pause, not a failed synchronization. */
class AutomaticSyncPause extends Error {
  constructor(readonly causeKind: 'background' | 'offline' | 'navigation' | 'account') {
    super('Automatic synchronization paused: ' + causeKind)
  }
}

export class CloudGameCoordinator {
  private readonly cloudSyncEvents = new EventBus<void>()
  private cloudBusy = false
  private readonly presentedRacerCards = new Set<string>()
  private startupFollowupPending = false
  private followupOwner: string | undefined
  private followupReuseFresh = true
  private followupAttempts = 0
  private followupRetryAt: number | null = null
  private followupTimer: ReturnType<typeof setTimeout> | undefined
  private automaticSync: AbortController | undefined
  private cloudForeground = true
  private cloudError: string | null = null
  private personalSyncNotice: string | null = null
  private rewardHistory: { owner: string; integrity: RewardIntegrity } | undefined
  private syncHistory: { owner: string; lastAttempt: number; lastSuccess: number | null; lastError: string | null; lastResult: string | null; phase: string | null; errorPhase: string | null; phaseDurationsMs: Record<string, number>; lastPause: CloudSyncInfo['lastPause'] } | undefined

  constructor(private readonly dependencies: CloudGameDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  get busy(): boolean { return this.cloudBusy }

  clearError(): void { this.cloudError = null }

  destroy(): void {
    this.automaticSync?.abort(new Error('Synchronization stopped.'))
    this.clearFollowup()
    this.cloudSyncEvents.clear()
  }

  pauseIfIneligible(): void {
    if (!this.canRunAutomaticSync()) this.pauseAutomaticSync()
  }

  scheduleFollowupAfterTransition(state: AppSnapshot, enteringHome: boolean, requestFollowup: () => void): void {
    if (this.startupFollowupPending && state.mode === 'home' && state.overlay.type === 'none') {
      queueMicrotask(() => this.drainStartupFollowup())
    } else if (enteringHome && this.shouldRequestStartupFollowup()) {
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
        if (this.state.overlay.type === 'quests' && this.economyAvailable()) this.claimCloudQuests(command.claims, command.period)
        break
      case 'claim-quest':
        if (this.state.overlay.type === 'quests' && this.economyAvailable()) this.claimCloudQuests([command.claim], command.claim.period)
        break
      case 'open-account-welcome':
        if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
          this.dependencies.update({ ...this.state, overlay: { type: 'account-welcome' }, notice: null })
        }
        break
      case 'open-quests':
        if (this.state.mode === 'home' && this.economyAvailable()) {
          this.dependencies.update({ ...this.state, overlay: { type: 'quests' }, notice: null })
          this.refreshCloudGameplay()
        }
        break
      default:
        return false
    }
    return true
  }

  hasFeatureLab(): boolean {
    return this.economyAvailable() && this.dependencies.cloudProgress?.snapshot()?.featureLab === true
  }

  economyAvailable(): boolean {
    const cloud = this.dependencies.cloudProgress
    return (this.dependencies.isOnline?.() ?? true) && Boolean(cloud?.snapshot()?.progress) && !cloud?.requiresReconnect?.()
  }

  /** Offline gameplay remains available; only the reward economy is disabled. */
  recordQuestActivity(event: QuestEvent): void {
    if (!this.economyAvailable()) return
    const cloud = this.dependencies.cloudProgress
    const owner = cloud?.snapshot()?.userId
    if (owner && this.dependencies.cloudActivityQueue && cloud?.recordActivity) {
      try { this.dependencies.cloudActivityQueue.enqueue(owner, this.dependencies.now(), event) }
      catch (error) { this.cloudError = error instanceof Error ? error.message : 'Could not save cloud activity.' }
    }
  }

  private usesCloudProgress(): boolean {
    const cloud = this.dependencies.cloudProgress
    return (this.dependencies.isOnline?.() ?? true) && Boolean(cloud?.snapshot()?.progress || cloud?.canRestore?.())
  }

  gameplayQuests(): QuestSnapshot | undefined {
    if (!this.economyAvailable()) return undefined
    const progress = this.dependencies.cloudProgress?.snapshot()?.progress
    if (!progress) return undefined
    return { source: 'cloud', ledger: progress.ledger, readOnly: this.cloudBusy || Boolean(this.cloudError),
      ownedOutfits: progress.ownedOutfits, equippedOutfits: progress.equippedOutfits,
      ...(progress.vintageSkin === undefined ? {} : { vintageSkin: progress.vintageSkin }),
      ...(progress.racerCards ? { racerCards: progress.racerCards } : {}),
      ...(progress.avatarRewards ? { avatarRewards: progress.avatarRewards } : {}),
      error: this.cloudError ?? (this.cloudBusy ? 'Synchronizing cloud inventory…' : null) }
  }

  subscribeCloudSync(listener: () => void): Unsubscribe {
    return this.cloudSyncEvents.subscribe(listener)
  }

  private setCloudBusy(busy: boolean): void {
    this.cloudBusy = busy
    this.cloudSyncEvents.publish()
  }

  queueWeeklyReward(cup: CircuitCup): void {
    if (!cup.rewardOwner || cup.completedAt === undefined || !this.dependencies.cloudRewardQueue) return
    const submission = decodeWeeklyRewardSubmission({ run: completedCupSubmission(cup), completedAt: cup.completedAt })
    if (submission) this.dependencies.cloudRewardQueue.enqueue(cup.rewardOwner, submission)
  }

  cloudSyncInfo(): CloudSyncInfo {
    const cloud = this.dependencies.cloudProgress
    const owner = cloud?.snapshot()?.userId ?? cloud?.rememberedUserId?.() ?? undefined
    const history = owner && this.syncHistory?.owner === owner ? this.syncHistory : undefined
    const queues = this.pendingCloudQueueCounts(owner)
    return this.createCloudSyncInfo(owner, history, queues)
  }

  private createCloudSyncInfo(
    owner: string | undefined,
    history: NonNullable<CloudGameCoordinator['syncHistory']> | undefined,
    queues: ReturnType<CloudGameCoordinator['pendingCloudQueueCounts']>,
  ): CloudSyncInfo {
    return {
      enabled: this.dependencies.personalSync?.enabled() ?? false,
      busy: this.cloudBusy,
      lastAttempt: history?.lastAttempt ?? null,
      lastSuccess: history?.lastSuccess ?? null,
      lastError: queues.queueError ?? history?.lastError ?? (owner ? this.cloudError : null),
      lastResult: history?.lastResult ?? null,
      pendingActivities: queues.pendingActivities,
      pendingRewards: queues.pendingRewards,
      rewardIntegrity: this.rewardHistory?.owner === owner ? this.rewardHistory?.integrity ?? null : null,
      startupFollowupPending: this.startupFollowupPending && this.followupOwner === owner,
      nextRetryAt: this.followupOwner === owner ? this.followupRetryAt : null,
      phase: history?.phase ?? null,
      errorPhase: history?.errorPhase ?? null,
      phaseDurationsMs: history?.phaseDurationsMs ?? {},
      lastPause: history?.lastPause ?? null,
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
        pendingActivities: this.dependencies.cloudActivityQueue?.pendingCount(owner) ?? null,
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

  private async synchronizeAccount(cloud: CloudProgressPort, explicit: boolean, signal?: AbortSignal, report?: CloudSyncProgress, accountOnly = false, reuseFresh = false): Promise<string> {
    const owner = cloud.snapshot()?.userId ?? cloud.rememberedUserId?.() ?? undefined
    const history = this.createSyncHistory(owner)
    if (history) this.syncHistory = history
    let phaseStarted = this.dependencies.now()
    const phase = (name: string | null) => {
      if (!history || history.phase === name) return
      const now = this.dependencies.now()
      if (history.phase) history.phaseDurationsMs[history.phase] = (history.phaseDurationsMs[history.phase] ?? 0) + Math.max(0, now - phaseStarted)
      history.phase = name
      phaseStarted = now
    }
    try {
      const context = await this.connectCloudAccount(cloud, owner, explicit, accountOnly, reuseFresh, signal, report, history, phase)
      if (accountOnly) {
        report?.(1, 'Account connected')
        return 'Cloud account initialized.'
      }
      const expired = await this.syncQuestActivities(cloud, signal, report, context.checkAccount, history, phase)
      const recoveredRewards = await this.syncEarnedRewards(cloud, explicit, signal, context.account, context.checkAccount, history, phase, report)
      const { result: libraryResult, fullSync } = await this.syncPersonalLibrary(explicit, signal, owner, context.account, context.checkAccount, history, phase, report)
      let result = libraryResult
      if (recoveredRewards) result += ' · ' + recoveredRewards + ' earned reward(s) recovered.'
      if (expired) this.personalSyncNotice = 'Some pending activities expired at the daily reset.'
      if (history && fullSync) {
        history.lastResult = result
        if (!history.lastError && context.account.progress) history.lastSuccess = this.dependencies.now()
      }
      report?.(1, history?.lastError ? 'Cloud sync needs attention' : context.account.progress ? (fullSync ? 'Cloud synchronization complete' : 'Cloud inventory synchronized') : 'Account connected')
      return result
    } catch (error) {
      this.recordSyncFailure(error, signal, history)
      throw error
    } finally {
      phase(null)
    }
  }

  private createSyncHistory(owner: string | undefined): NonNullable<CloudGameCoordinator['syncHistory']> | undefined {
    if (!owner) return undefined
    const previous = this.syncHistory?.owner === owner ? this.syncHistory : undefined
    return {
      owner,
      lastAttempt: this.dependencies.now(),
      lastSuccess: previous?.lastSuccess ?? null,
      lastError: previous?.lastError ?? null,
      lastResult: previous?.lastResult ?? null,
      phase: null,
      errorPhase: previous?.errorPhase ?? null,
      phaseDurationsMs: {},
      lastPause: previous?.lastPause ?? null,
    }
  }

  private async connectCloudAccount(
    cloud: CloudProgressPort,
    owner: string | undefined,
    explicit: boolean,
    accountOnly: boolean,
    reuseFresh: boolean,
    signal: AbortSignal | undefined,
    report: CloudSyncProgress | undefined,
    history: NonNullable<CloudGameCoordinator['syncHistory']> | undefined,
    phase: (name: string | null) => void,
  ): Promise<{ account: Awaited<ReturnType<CloudProgressPort['refresh']>>; checkAccount: () => void }> {
    signal?.throwIfAborted()
    phase('account')
    report?.(0, 'Connecting Google account')
    const cached = reuseFresh && cloud.needsRefresh?.() === false ? cloud.snapshot() : undefined
    const allowCredentialRequest = explicit || accountOnly || (this.state.mode === 'home' && this.state.overlay.type === 'none')
    const account = cached ?? await cloud.refresh(signal, allowCredentialRequest)
    signal?.throwIfAborted()
    if (owner && account.userId !== owner) throw new Error('Account changed.')
    const epoch = cloud.accountEpoch?.()
    const checkAccount = () => {
      signal?.throwIfAborted()
      if (cloud.snapshot()?.userId !== account.userId || cloud.accountEpoch?.() !== epoch) throw new Error('Account changed.')
    }
    checkAccount()
    if (history?.errorPhase === 'account') {
      history.lastError = null
      history.errorPhase = null
    }
    return { account, checkAccount }
  }

  private async syncQuestActivities(
    cloud: CloudProgressPort,
    signal: AbortSignal | undefined,
    report: CloudSyncProgress | undefined,
    checkAccount: () => void,
    history: NonNullable<CloudGameCoordinator['syncHistory']> | undefined,
    phase: (name: string | null) => void,
  ): Promise<number | undefined> {
    phase('quests')
    report?.(.2, 'Synchronizing quests')
    const expired = await this.dependencies.cloudActivityQueue?.flush(cloud, this.dependencies.now(), signal, (done, total) => {
      report?.(.2 + .15 * (total ? done / total : 1), 'Synchronizing quests · ' + done + '/' + total)
    })
    checkAccount()
    if (history?.errorPhase === 'quests') {
      history.lastError = null
      history.errorPhase = null
    }
    return expired
  }

  private async syncEarnedRewards(
    cloud: CloudProgressPort,
    explicit: boolean,
    signal: AbortSignal | undefined,
    account: Awaited<ReturnType<CloudProgressPort['refresh']>>,
    checkAccount: () => void,
    history: NonNullable<CloudGameCoordinator['syncHistory']> | undefined,
    phase: (name: string | null) => void,
    report: CloudSyncProgress | undefined,
  ): Promise<number> {
    if (!account.progress || !cloud.reconcileRewards || (!explicit && !this.canRunAutomaticSync())) return 0
    phase('rewards')
    report?.(.35, 'Recovering earned rewards')
    for (const checkpoint of [this.state.cupProgress?.checkpoint, this.state.cupProgress?.lastCompleted, ...(this.state.cupProgress?.pendingPublications ?? [])]) {
      if (checkpoint?.rewardOwner === account.userId) this.queueWeeklyReward(checkpoint)
    }
    await this.dependencies.cloudRewardQueue?.flush(cloud, signal)
    checkAccount()
    const integrity = await cloud.reconcileRewards(signal)
    checkAccount()
    this.rewardHistory = { owner: account.userId, integrity }
    const recoveredRewards = integrity.recovered
    if (recoveredRewards || (integrity.inventoryRevision ?? 0) > account.progress.revision) {
      await cloud.refresh(signal, false)
      checkAccount()
    }
    if (integrity.pendingMore || integrity.pending > 0) throw new Error('Earned rewards are still pending; synchronization will retry.', { cause: new CloudHttpError('server') })
    if (history?.errorPhase === 'rewards') {
      history.lastError = null
      history.errorPhase = null
    }
    return recoveredRewards
  }

  private async syncPersonalLibrary(
    explicit: boolean,
    signal: AbortSignal | undefined,
    owner: string | undefined,
    account: Awaited<ReturnType<CloudProgressPort['refresh']>>,
    checkAccount: () => void,
    history: NonNullable<CloudGameCoordinator['syncHistory']> | undefined,
    phase: (name: string | null) => void,
    report: CloudSyncProgress | undefined,
  ): Promise<{ result: string; fullSync: boolean }> {
    const sync = this.dependencies.personalSync
    let result = 'Cloud inventory and activities synchronized.'
    const fullSync = !account.trackBackupsAllowed || Boolean(sync && (explicit || (sync.enabled() && this.state.mode === 'home' && this.state.overlay.type === 'none')))
    if (account.trackBackupsAllowed && sync && fullSync) {
      try {
        phase('library')
        result = await sync.sync(explicit, false, signal, (fraction, label) => {
          phase(label.includes('tracks') ? 'tracks' : label.includes('records') ? 'records' : label.includes('ghosts') ? 'ghosts' : 'library')
          report?.(.35 + .65 * fraction, label)
        })
        checkAccount()
        if (history) {
          history.lastError = result.includes('conflict(s)') ? result : null
          history.errorPhase = history.lastError ? 'library' : null
        }
        if (result.includes('conflict(s)')) this.personalSyncNotice = result
      } catch (error) {
        if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) throw error
        if (history) {
          history.lastError = error instanceof Error ? error.message : 'Device synchronization failed.'
          history.errorPhase = history.phase ?? 'library'
        }
        if (explicit || signal?.aborted) throw error
        if (signal && this.automaticSync?.signal === signal) this.deferAutomaticRetry(error, true, owner)
        this.personalSyncNotice = history?.lastError ?? 'Device synchronization failed.'
        return { result: this.personalSyncNotice, fullSync }
      }
    } else if (fullSync && history) {
      history.lastError = null
      history.errorPhase = null
    }
    return { result, fullSync }
  }

  private recordSyncFailure(error: unknown, signal: AbortSignal | undefined, history: NonNullable<CloudGameCoordinator['syncHistory']> | undefined): void {
    if (!history) return
    if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) {
      history.lastPause = { at: this.dependencies.now(), phase: history.phase, reason: signal.reason.causeKind }
      return
    }
    history.lastError = error instanceof Error ? error.message : 'Cloud synchronization failed.'
    history.errorPhase = history.phase
  }

  async syncStartupCloud(signal: AbortSignal, report: CloudSyncProgress): Promise<void> {
    const cloud = this.dependencies.cloudProgress
    if (!cloud?.canRestore?.() || this.state.mode !== 'home' || this.state.overlay.type !== 'none' || this.cloudBusy) return
    this.setCloudBusy(true)
    try {
      await this.synchronizeAccount(cloud, false, signal, report, true)
      this.cloudError = null
    } catch (error) {
      this.personalSyncNotice = error instanceof Error ? error.message : 'Startup cloud synchronization failed.'
      const owner = this.cloudOwner()
      const at = syncRetryAt(error, Date.now(), 0, false)
      // The entry follow-up normally retries immediately. Only a longer
      // server-imposed delay needs to survive the transition from the title.
      if (owner && at !== null && at > Date.now() + 1000) {
        this.followupOwner = owner
        this.followupRetryAt = at
      }
      throw error
    } finally {
      this.setCloudBusy(false)
      if (!this.dependencies.isDestroyed() && this.state.mode === 'home' && this.state.overlay.type === 'none') {
        this.dependencies.update({ ...this.state, ...this.dependencies.librarySnapshot() })
      }
      this.drainStartupFollowup()
    }
  }

  /** Background/foreground changes never prompt or run library work off the home screen. */
  setCloudForeground(active: boolean): void {
    this.cloudForeground = active
    if (!active) this.pauseAutomaticSync()
    else this.drainStartupFollowup()
  }

  cloudOwner(): string | undefined {
    const cloud = this.dependencies.cloudProgress
    return cloud?.snapshot()?.userId ?? cloud?.rememberedUserId?.() ?? undefined
  }

  private clearFollowup(): void {
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    this.startupFollowupPending = false
    this.followupOwner = undefined
    this.followupAttempts = 0
    this.followupRetryAt = null
    this.followupReuseFresh = true
  }

  canRunAutomaticSync(): boolean {
    return !this.dependencies.isDestroyed() && this.cloudForeground && (this.dependencies.isOnline?.() ?? true) &&
      this.state.mode === 'home' && this.state.overlay.type === 'none'
  }

  pauseAutomaticSync(): void {
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    const active = this.automaticSync
    if (!active || active.signal.aborted) return
    // Retain the request, not a captured payload or another account's credential.
    if (!this.dependencies.isDestroyed() && this.followupOwner === this.cloudOwner()) this.startupFollowupPending = true
    const reason = this.followupOwner !== this.cloudOwner() ? 'account' : !this.cloudForeground ? 'background'
      : !(this.dependencies.isOnline?.() ?? true) ? 'offline' : 'navigation'
    active.abort(new AutomaticSyncPause(reason))
    this.cloudSyncEvents.publish()
  }

  private deferAutomaticRetry(error: unknown, library: boolean, owner: string | undefined): void {
    if (this.dependencies.isDestroyed() || !owner || this.followupOwner !== owner || owner !== this.cloudOwner()) return
    const at = syncRetryAt(error, Date.now(), this.followupAttempts, library)
    if (at === null) return
    this.followupAttempts++
    this.followupRetryAt = at
    this.followupReuseFresh = library
    this.startupFollowupPending = true
    this.cloudSyncEvents.publish()
  }

  /** Called after entry and on foreground/online changes; requests coalesce by owner. */

  queueAutomaticSync(reuseFresh: boolean): void {
    const cloud = this.dependencies.cloudProgress
    const owner = this.cloudOwner()
    if (this.dependencies.isDestroyed() || !owner || !cloud || (!cloud.snapshot() && !cloud.canRestore?.())) return
    if (this.followupOwner !== owner) this.clearFollowup()
    if (!this.startupFollowupPending && !this.automaticSync) {
      this.followupAttempts = 0
      if ((this.followupRetryAt ?? 0) <= Date.now()) this.followupRetryAt = null
      this.followupReuseFresh = reuseFresh
    } else this.followupReuseFresh &&= reuseFresh
    this.followupOwner = owner
    this.startupFollowupPending = true
    this.cloudSyncEvents.publish()
    this.drainStartupFollowup()
  }

  private drainStartupFollowup(): void {
    if (!this.startupFollowupPending || this.dependencies.isDestroyed()) return
    if (this.followupOwner !== this.cloudOwner()) {
      this.clearFollowup()
      this.cloudSyncEvents.publish()
      return
    }
    if (this.cloudBusy || !this.canRunAutomaticSync()) return
    const remaining = (this.followupRetryAt ?? 0) - Date.now()
    if (remaining > 0) {
      if (this.followupTimer === undefined) this.followupTimer = setTimeout(() => {
        this.followupTimer = undefined
        this.drainStartupFollowup()
      }, Math.min(remaining, 2_147_483_647))
      return
    }
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    this.startupFollowupPending = false
    this.followupRetryAt = null
    const reuseFresh = this.followupReuseFresh
    const owner = this.followupOwner
    const active = new AbortController()
    this.automaticSync = active
    this.runCloudMutation(async cloud => {
      try {
        await this.synchronizeAccount(cloud, false, active.signal, undefined, false, reuseFresh)
        if (this.followupOwner === owner && !this.startupFollowupPending) this.clearFollowup()
      } catch (error) {
        if (active.signal.aborted) return
        this.deferAutomaticRetry(error, false, owner)
        throw error
      } finally {
        if (this.automaticSync === active) this.automaticSync = undefined
      }
    }, true)
  }

  async syncPersonalData(recoverMissing = false): Promise<string> {
    const cloud = this.dependencies.cloudProgress
    if (!cloud || this.state.mode !== 'home') throw new Error('Return home before synchronizing device data.')
    if (this.cloudBusy) throw new Error('Synchronization already in progress.')
    if (this.followupOwner === this.cloudOwner() && (this.followupRetryAt ?? 0) > Date.now()) {
      throw new Error('Cloud synchronization is waiting to retry. Try again shortly.')
    }
    this.setCloudBusy(true)
    try {
      if (recoverMissing) {
        if (!this.dependencies.personalSync) throw new Error('Cloud recovery unavailable.')
        return await this.dependencies.personalSync.sync(true, true)
      }
      const result = await this.synchronizeAccount(cloud, true)
      this.cloudError = null
      return result
    } finally { this.setCloudBusy(false); this.drainStartupFollowup() }
  }

  refreshCloudGameplay(reuseFresh = false): void {
    if (!(this.dependencies.isOnline?.() ?? true) || !this.cloudForeground ||
        (!this.dependencies.cloudProgress?.snapshot() && !this.dependencies.cloudProgress?.canRestore?.())) return
    if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
      this.queueAutomaticSync(reuseFresh)
      return
    }
    // Navigation may refresh inventory, but never bypass a server retry hint.
    if (this.followupOwner === this.cloudOwner() && (this.followupRetryAt ?? 0) > Date.now()) return
    this.runCloudMutation(async cloud => {
      await this.synchronizeAccount(cloud, false, undefined, undefined, false, reuseFresh)
    }, true)
  }

  private claimCloudQuests(claims: readonly QuestClaim[], period?: QuestPeriod): void {
    this.runCloudMutation(cloud => this.processCloudQuestClaims(cloud, claims, period))
  }

  private async processCloudQuestClaims(cloud: CloudProgressPort, claims: readonly QuestClaim[], period?: QuestPeriod): Promise<void> {
    const userId = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    const rewards = new Map<PaintReward['color'], number>()
    const sameAccount = () => Boolean(userId) && cloud.snapshot()?.userId === userId && cloud.accountEpoch?.() === epoch
    try {
      for (const claim of claims) {
        if (!this.canContinueQuestClaims(sameAccount)) break
        const shouldContinue = await this.claimOneQuestReward(cloud, claim, userId, sameAccount, rewards)
        if (!shouldContinue) break
      }
    } finally {
      this.publishQuestClaimReceipt(sameAccount, rewards, period)
    }
  }

  private canContinueQuestClaims(sameAccount: () => boolean): boolean {
    return !this.dependencies.isDestroyed() && this.economyAvailable() && this.state.overlay.type === 'quests' && sameAccount()
  }

  private async claimOneQuestReward(
    cloud: CloudProgressPort,
    claim: QuestClaim,
    userId: string | undefined,
    sameAccount: () => boolean,
    rewards: Map<PaintReward['color'], number>,
  ): Promise<boolean> {
    const before = cloud.snapshot()?.progress
    if (!before || before.ledger[claim.period].id !== claim.periodId || before.ledger[claim.period].claimed.includes(claim.reward)) return false
    const result = await cloud.claim(claim)
    if (!sameAccount() || result.userId !== userId) return false
    const transaction = result.transaction
    if (!transaction) {
      if (result.progress?.ledger[claim.period].id === claim.periodId && result.progress.ledger[claim.period].claimed.includes(claim.reward)) {
        throw new Error('Claim committed without a ledger receipt. Check your paint history.')
      }
      return false
    }
    if (transaction.type !== 'quest-reward' || transaction.sourceId !== 'quest:' + claim.period + ':' + claim.periodId + ':' + claim.reward) {
      throw new Error('Claim returned an unexpected ledger receipt.')
    }
    for (const color of PAINT_IDS) {
      const count = transaction.delta[color] ?? 0
      if (count > 0) rewards.set(color, (rewards.get(color) ?? 0) + count)
    }
    return true
  }

  private publishQuestClaimReceipt(
    sameAccount: () => boolean,
    rewards: Map<PaintReward['color'], number>,
    period: QuestPeriod | undefined,
  ): void {
    if (this.dependencies.isDestroyed() || this.state.overlay.type !== 'quests' || !sameAccount()) return
    const receipt = PAINT_IDS.flatMap(color => {
      const count = rewards.get(color)
      return count ? [{ color, count }] : []
    })
    if (period || receipt.length) this.dependencies.update({ ...this.state,
      ...(period ? { overlay: { type: 'quests' as const, period } } : {}),
      ...(receipt.length ? { questRedemption: receipt } : {}) })
  }

  runCloudMutation(operation: (cloud: CloudProgressPort) => Promise<void>, read = false): void {
    const cloud = this.dependencies.cloudProgress
    if (!cloud || !(this.dependencies.isOnline?.() ?? true) || this.cloudBusy || (!read && (!this.economyAvailable() || this.cloudError))) return
    const owner = cloud.snapshot()?.userId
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
      if (owner && currentOwner && owner !== currentOwner) return
      this.cloudError = error instanceof Error ? error.message : 'Cloud inventory request failed.'
    }).finally(() => {
      this.setCloudBusy(false)
      if (!this.dependencies.isDestroyed() && this.state.mode === 'home' && this.state.overlay.type !== 'options') this.dependencies.update({ ...this.state, ...(this.dependencies.personalSync ? this.dependencies.librarySnapshot() : {}), notice: this.cloudError ?? this.personalSyncNotice })
      this.drainStartupFollowup()
    })
  }

  attachQuestPresentation(state: AppSnapshot): AppSnapshot {
    const quests = this.gameplayQuests()
    const previousPending = this.state.quests ? pendingQuestRewards(this.state.quests.ledger) : 0
    const newlyReady = quests ? pendingQuestRewards(quests.ledger) - previousPending : 0
    const completed = Boolean(this.state.quests && quests && !quests.error && newlyReady > 0)
    let normalized: AppSnapshot = {
      ...state,
      quests,
      featureLab: this.hasFeatureLab(),
      ...(!quests && state.overlay.type === 'quests' ? { overlay: { type: 'none' as const } } : {}),
      ...(completed ? { questCompletion: { count: newlyReady } } : {}),
    }
    const owner = this.dependencies.cloudProgress?.snapshot()?.userId
    normalized = this.reconcileRacerRewardOverlay(normalized, owner)
    return this.presentPendingRacerReward(normalized, owner, quests)
  }

  private reconcileRacerRewardOverlay(state: AppSnapshot, owner: string | undefined): AppSnapshot {
    if (state.overlay.type !== 'racer-reward' || owner === state.overlay.owner) return state
    return { ...state, overlay: { type: 'none' } }
  }

  private presentPendingRacerReward(state: AppSnapshot, owner: string | undefined, quests: QuestSnapshot | undefined): AppSnapshot {
    if (state.mode !== 'home' || state.overlay.type !== 'none' || !this.cloudForeground || !owner ||
      !quests || quests.readOnly || quests.error) return state
    const pending = quests.racerCards?.filter(card => !card.revealed &&
      !this.presentedRacerCards.has(JSON.stringify([owner, card.week]))).sort((a, b) => a.week - b.week)[0]
    if (!pending) return state
    this.presentedRacerCards.add(JSON.stringify([owner, pending.week]))
    return { ...state, overlay: { type: 'racer-reward', owner, week: pending.week } }
  }

  private shouldRequestStartupFollowup(): boolean {
    return this.usesCloudProgress() && Boolean(
      this.dependencies.cloudActivityQueue || this.dependencies.cloudRewardQueue || this.dependencies.personalSync,
    )
  }
}
