import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort, CloudSyncInfo, CloudSyncProgress } from './cloudProgress'
import type { CloudActivityQueue } from './cloudActivityQueue'
import type { CloudRewardQueue } from './cloudRewardQueue'
import type { PersonalSync } from './personalSync'
import type { CircuitCup } from '@/application/race/circuitCup'
import type { RewardIntegrity } from '@/domain/progression/rewards'
import { CloudHttpError } from './cloudHttp'
import { AutomaticSyncPause } from './automaticCloudSync'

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
  readonly queueWeeklyReward: (cup: CircuitCup) => void
  readonly setNotice: (notice: string) => void
}

/** Executes the serialized account, quest, reward and library synchronization phases. */
export class CloudAccountSync {
  private syncHistory: CloudAccountSyncHistory | undefined
  private rewardHistory: { owner: string; integrity: RewardIntegrity } | undefined

  constructor(private readonly dependencies: CloudAccountSyncDependencies) {}

  private get state(): Pick<AppSnapshot, 'mode' | 'overlay' | 'cupProgress'> {
    return this.dependencies.snapshot()
  }

  historyFor(owner: string | undefined): CloudAccountSyncHistory | undefined {
    return owner && this.syncHistory?.owner === owner ? this.syncHistory : undefined
  }

  rewardIntegrityFor(owner: string | undefined): RewardIntegrity | null {
    return this.rewardHistory?.owner === owner ? this.rewardHistory?.integrity ?? null : null
  }

  async synchronizeAccount(cloud: CloudProgressPort, explicit: boolean, signal?: AbortSignal, report?: CloudSyncProgress, accountOnly = false, reuseFresh = false): Promise<string> {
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
      if (expired) this.dependencies.setNotice('Some pending activities expired at the daily reset.')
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
    accountOnly: boolean,
    reuseFresh: boolean,
    signal: AbortSignal | undefined,
    report: CloudSyncProgress | undefined,
    history: CloudAccountSyncHistory | undefined,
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
    history: CloudAccountSyncHistory | undefined,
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
    history: CloudAccountSyncHistory | undefined,
    phase: (name: string | null) => void,
    report: CloudSyncProgress | undefined,
  ): Promise<number> {
    if (!account.progress || !cloud.reconcileRewards || (!explicit && !this.dependencies.canRunAutomaticSync())) return 0
    phase('rewards')
    report?.(.35, 'Recovering earned rewards')
    for (const checkpoint of [this.state.cupProgress?.checkpoint, this.state.cupProgress?.lastCompleted, ...(this.state.cupProgress?.pendingPublications ?? [])]) {
      if (checkpoint?.rewardOwner === account.userId) this.dependencies.queueWeeklyReward(checkpoint)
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
    history: CloudAccountSyncHistory | undefined,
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
        if (result.includes('conflict(s)')) this.dependencies.setNotice(result)
      } catch (error) {
        if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) throw error
        if (history) {
          history.lastError = error instanceof Error ? error.message : 'Device synchronization failed.'
          history.errorPhase = history.phase ?? 'library'
        }
        if (explicit || signal?.aborted) throw error
        if (signal && this.dependencies.isActiveSignal(signal)) this.dependencies.deferLibraryRetry(error, owner)
        const notice = history?.lastError ?? 'Device synchronization failed.'
        this.dependencies.setNotice(notice)
        return { result: notice, fullSync }
      }
    } else if (fullSync && history) {
      history.lastError = null
      history.errorPhase = null
    }
    return { result, fullSync }
  }

  private recordSyncFailure(error: unknown, signal: AbortSignal | undefined, history: CloudAccountSyncHistory | undefined): void {
    if (!history) return
    if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) {
      history.lastPause = { at: this.dependencies.now(), phase: history.phase, reason: signal.reason.causeKind }
      return
    }
    history.lastError = error instanceof Error ? error.message : 'Cloud synchronization failed.'
    history.errorPhase = history.phase
  }

}
