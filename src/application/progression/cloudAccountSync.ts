import { BillingError } from './billingClient'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort, CloudSyncInfo, CloudSyncProgress } from './cloudProgress'
import type { CloudActivityQueue } from './cloudActivityQueue'
import type { CloudRewardQueue } from './cloudRewardQueue'
import type { PersonalSync } from './personalSync'
import type { CircuitCup } from '@/application/race/circuitCup'
import { hasPendingCupFinalization, type RewardIntegrity } from '@/domain/progression/rewards'
import { CloudHttpError } from './cloudHttp'
import { ShopConflict } from './shopClient'
import { AutomaticSyncPause } from './automaticCloudSync'

const SYNC_FRESH_MS = 5 * 60_000
function freshTimestamp(at: number | null, now: number): boolean {
  return at !== null && now >= at && now - at < SYNC_FRESH_MS
}

export type CloudAccountSyncHistory = { owner: string; lastAttempt: number; lastSuccess: number | null; lastError: string | null; lastResult: string | null; phase: string | null; errorPhase: string | null; phaseDurationsMs: Record<string, number>; lastPause: CloudSyncInfo['lastPause'] }

interface CloudAccountSyncDependencies {
  readonly cloudActivityQueue: CloudActivityQueue | undefined
  readonly cloudRewardQueue: CloudRewardQueue | undefined
  readonly personalSync: Pick<PersonalSync, 'enabled' | 'sync'> | undefined
  readonly now: () => number
  readonly snapshot: () => Pick<AppSnapshot, 'mode' | 'overlay' | 'cupProgress'>
  readonly canRunAutomaticSync: () => boolean
  readonly isActiveSignal: (signal: AbortSignal) => boolean
  readonly deferLibraryRetry: (error: unknown, owner: string | undefined) => void
  readonly deferCupFinalization: (owner: string) => void
  readonly queueWeeklyReward: (cup: CircuitCup) => void
  readonly setNotice: (notice: string) => void
}

/** Executes the serialized account, quest, reward and library synchronization phases. */
export class CloudAccountSync {
  private completedAccount: { owner: string; epoch: number | undefined; at: number } | undefined
  private syncHistory: CloudAccountSyncHistory | undefined
  private rewardHistory: { owner: string; integrity: RewardIntegrity } | undefined

  constructor(private readonly dependencies: CloudAccountSyncDependencies) {}

  private get state(): Pick<AppSnapshot, 'mode' | 'overlay' | 'cupProgress'> {
    return this.dependencies.snapshot()
  }

  historyFor(owner: string | undefined): CloudAccountSyncHistory | undefined {
    return owner && this.syncHistory?.owner === owner ? this.syncHistory : undefined
  }

  hasFreshAccountSync(cloud: CloudProgressPort): boolean {
    const completed = this.completedAccount
    return Boolean(completed && completed.owner === cloud.snapshot()?.userId &&
      completed.epoch === cloud.accountEpoch?.() && freshTimestamp(completed.at, this.dependencies.now()))
  }

  hasFreshLibrarySync(owner: string | undefined): boolean {
    const history = this.historyFor(owner)
    return Boolean(history && !history.lastError && freshTimestamp(history.lastSuccess, this.dependencies.now()))
  }

  private rememberAccountSuccess(cloud: CloudProgressPort, recoveredRewards: number | undefined): void {
    const account = cloud.snapshot()
    if (recoveredRewards === undefined || !account?.progress) return
    this.completedAccount = { owner: account.userId, epoch: cloud.accountEpoch?.(), at: this.dependencies.now() }
  }

  rewardIntegrityFor(owner: string | undefined): RewardIntegrity | null {
    return this.rewardHistory?.owner === owner ? this.rewardHistory?.integrity ?? null : null
  }

  async synchronizeAccount(cloud: CloudProgressPort, explicit: boolean, signal?: AbortSignal, { report, accountOnly = false, reuseFresh = false }: {
    report?: CloudSyncProgress | undefined
    accountOnly?: boolean | undefined
    reuseFresh?: boolean | undefined
  } = {}): Promise<string> {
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
      const context = await this.connectCloudAccount(cloud, owner, explicit, { accountOnly, reuseFresh, signal, report, history, phase })
      context.checkAccount()
      if (accountOnly) {
        report?.(1, 'Account connected')
        return 'Cloud account initialized.'
      }
      const expired = await this.syncQuestActivities(cloud, signal, report, { checkAccount: context.checkAccount, history, phase })
      const recoveredRewards = await this.syncEarnedRewards(cloud, explicit, signal, { account: context.account, checkAccount: context.checkAccount, history, phase, report })
      context.checkAccount()
      this.rememberAccountSuccess(cloud, recoveredRewards)
      const { result: libraryResult, fullSync } = await this.syncPersonalLibrary(explicit, signal, owner, { account: context.account, checkAccount: context.checkAccount, history, phase, report })
      let result = libraryResult
      if (recoveredRewards) result += ` · ${recoveredRewards} earned reward(s) recovered.`
      if (expired) this.dependencies.setNotice('Some pending activities expired at the daily reset.')
      if (history && fullSync) {
        history.lastResult = result
        if (!history.lastError && context.account.progress) history.lastSuccess = this.dependencies.now()
      }
      if (report) {
        const label = this.completionLabel(history, Boolean(context.account.progress), fullSync)
        report(1, label)
      }
      this.recoverPayments(cloud)
      return result
    } catch (error) {
      this.recordSyncFailure(error, signal, history)
      throw error
    } finally {
      phase(null)
    }
  }

  private recoverPayments(cloud: CloudProgressPort) {
    const account = cloud.snapshot()
    if (!this.isIdleHome() || !account?.billingAvailable || !cloud.billing) return
    void cloud.billing.recover().catch(error => {
      if (error instanceof BillingError && error.kind === 'scope') return
      if (cloud.snapshot()?.userId === account.userId)
        this.dependencies.setNotice('Could not check all past purchases. Open the Shop wallet to check status.')
    })
  }

  private createSyncHistory(owner: string | undefined): CloudAccountSyncHistory | undefined {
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
    { accountOnly, reuseFresh, signal, report, history, phase }: {
      accountOnly: boolean
      reuseFresh: boolean
      signal: AbortSignal | undefined
      report: CloudSyncProgress | undefined
      history: CloudAccountSyncHistory | undefined
      phase: (name: string | null) => void
    },
  ): Promise<{ account: Awaited<ReturnType<CloudProgressPort['refresh']>>; checkAccount: () => void }> {
    signal?.throwIfAborted()
    phase('account')
    report?.(0, 'Connecting account')
    const cached = reuseFresh && cloud.needsRefresh?.() === false ? cloud.snapshot() : undefined
    const allowCredentialRequest = explicit || accountOnly || this.isIdleHome()
    const account = cached ?? await cloud.refresh(signal, allowCredentialRequest)
    signal?.throwIfAborted()
    if (owner && account.userId !== owner) throw new Error('Account changed.')
    const epoch = cloud.accountEpoch?.()
    const checkAccount = () => {
      signal?.throwIfAborted()
      if (cloud.snapshot()?.userId !== account.userId || cloud.accountEpoch?.() !== epoch) throw new Error('Account changed.')
    }
    checkAccount()
    const current = await this.recoverShop(cloud, account, checkAccount, signal)
    this.clearPhaseError(history, 'account')
    return { account: current, checkAccount }
  }

  private async recoverShop(cloud: CloudProgressPort, account: Awaited<ReturnType<CloudProgressPort['refresh']>>,
    checkAccount: () => void, signal: AbortSignal | undefined): Promise<Awaited<ReturnType<CloudProgressPort['refresh']>>> {
    if (!cloud.shop || !account.progress || account.authOnly || account.rehearsal || cloud.rehearsalKey?.()) return account
    const receipt = await cloud.shop.recover().catch((error: unknown) => {
      checkAccount()
      // A separate receipt service or local journal failure must not block race rewards.
      this.dependencies.setNotice(error instanceof ShopConflict
        ? 'The pending Shop transaction did not go through. Open the Shop to review the latest terms.'
        : 'Shop recovery failed. Your pending order is still on this device. Open the Shop to retry.')
      return null
    })
    checkAccount()
    const latest = cloud.snapshot() ?? account
    if (!receipt || (latest.progress?.revision ?? 0) > receipt.command.expectedRevision) return latest
    const refreshed = await cloud.refresh(signal, false)
    checkAccount()
    return refreshed
  }

  private async syncQuestActivities(
    cloud: CloudProgressPort,
    signal: AbortSignal | undefined,
    report: CloudSyncProgress | undefined,
    { checkAccount, history, phase }: { checkAccount: () => void; history: CloudAccountSyncHistory | undefined; phase: (name: string | null) => void },
  ): Promise<number | undefined> {
    phase('quests')
    report?.(.2, 'Synchronizing quests')
    const expired = await this.dependencies.cloudActivityQueue?.flush(cloud, this.dependencies.now(), signal, (done, total) => {
      report?.(.2 + .15 * (total ? done / total : 1), `Synchronizing quests · ${done}/${total}`)
    })
    checkAccount()
    this.clearPhaseError(history, 'quests')
    return expired
  }

  private async syncEarnedRewards(
    cloud: CloudProgressPort,
    explicit: boolean,
    signal: AbortSignal | undefined,
    { account, checkAccount, history, phase, report }: {
      account: Awaited<ReturnType<CloudProgressPort['refresh']>>
      checkAccount: () => void
      history: CloudAccountSyncHistory | undefined
      phase: (name: string | null) => void
      report: CloudSyncProgress | undefined
    },
  ): Promise<number | undefined> {
    if (account.rehearsal || cloud.rehearsalKey?.()) return undefined
    if (!explicit && !this.dependencies.canRunAutomaticSync()) return undefined
    if (!account.progress || !cloud.reconcileRewards) return 0
    phase('rewards')
    report?.(.35, 'Recovering earned rewards')
    this.queueCompletedCupRewards(account)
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
    if (hasPendingCupFinalization(integrity.cupFinalization)) this.dependencies.deferCupFinalization(account.userId)
    this.clearPhaseError(history, 'rewards')
    return recoveredRewards
  }

  private queueCompletedCupRewards(account: Awaited<ReturnType<CloudProgressPort['refresh']>>): void {
    const cup = this.state.cupProgress
    if (!cup) return
    for (const checkpoint of [cup.checkpoint, cup.lastCompleted, ...(cup.pendingPublications ?? [])]) {
      if (checkpoint?.rewardOwner === account.userId) this.dependencies.queueWeeklyReward(checkpoint)
    }
  }

  private completionLabel(history: CloudAccountSyncHistory | undefined, hasProgress: boolean, fullSync: boolean): string {
    if (history?.lastError) return 'Cloud sync needs attention'
    if (!hasProgress) return 'Account connected'
    return fullSync ? 'Cloud synchronization complete' : 'Cloud inventory synchronized'
  }

  private clearPhaseError(history: CloudAccountSyncHistory | undefined, phase: string): void {
    if (history?.errorPhase === phase) {
      history.lastError = null
      history.errorPhase = null
    }
  }

  private isIdleHome(): boolean {
    return this.state.mode === 'home' && this.state.overlay.type === 'none'
  }

  private async syncPersonalLibrary(
    explicit: boolean,
    signal: AbortSignal | undefined,
    owner: string | undefined,
    { account, checkAccount, history, phase, report }: {
      account: Awaited<ReturnType<CloudProgressPort['refresh']>>
      checkAccount: () => void
      history: CloudAccountSyncHistory | undefined
      phase: (name: string | null) => void
      report: CloudSyncProgress | undefined
    },
  ): Promise<{ result: string; fullSync: boolean }> {
    const sync = this.dependencies.personalSync
    const inventoryResult = 'Cloud inventory and activities synchronized.'
    if (account.rehearsal || !account.trackBackupsAllowed) {
      if (history) {
        history.lastError = null
        history.errorPhase = null
      }
      return { result: inventoryResult, fullSync: true }
    }
    if (!sync || !(explicit || (sync.enabled() && this.isIdleHome()))) {
      return { result: inventoryResult, fullSync: false }
    }
    try {
      phase('library')
      const result = await sync.sync(explicit, false, signal, (fraction, label) => {
        phase(['tracks', 'records', 'ghosts'].find(kind => label.includes(kind)) ?? 'library')
        report?.(.35 + .65 * fraction, label)
      })
      checkAccount()
      const conflict = result.includes('conflict(s)')
      if (history) {
        history.lastError = conflict ? result : null
        history.errorPhase = conflict ? 'library' : null
      }
      if (conflict) this.dependencies.setNotice(result)
      return { result, fullSync: true }
    } catch (error) {
      return this.handleLibraryFailure(error, explicit, signal, owner, history)
    }
  }

  private handleLibraryFailure(
    error: unknown,
    explicit: boolean,
    signal: AbortSignal | undefined,
    owner: string | undefined,
    history: CloudAccountSyncHistory | undefined,
  ): { result: string; fullSync: boolean } {
    if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) throw error
    if (history) {
      history.lastError = error instanceof Error ? error.message : 'Device synchronization failed.'
      history.errorPhase = history.phase ?? 'library'
    }
    if (explicit || signal?.aborted) throw error
    if (signal && this.dependencies.isActiveSignal(signal)) this.dependencies.deferLibraryRetry(error, owner)
    const notice = history?.lastError ?? 'Device synchronization failed.'
    this.dependencies.setNotice(notice)
    return { result: notice, fullSync: true }
  }

  private recordSyncFailure(error: unknown, signal: AbortSignal | undefined, history: CloudAccountSyncHistory | undefined): void {
    if (history?.phase === 'account' || history?.phase === 'quests' || history?.phase === 'rewards') this.completedAccount = undefined
    if (!history) return
    if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) {
      history.lastPause = { at: this.dependencies.now(), phase: history.phase, reason: signal.reason.causeKind }
      return
    }
    history.lastError = error instanceof Error ? error.message : 'Cloud synchronization failed.'
    history.errorPhase = history.phase
  }

}
