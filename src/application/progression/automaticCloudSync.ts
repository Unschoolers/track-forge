import type { CloudProgressPort } from './cloudProgress'
import { syncRetryAt } from './cloudSyncRetry'

interface AutomaticCloudSyncDependencies {
  readonly owner: () => string | undefined
  readonly canQueue: () => boolean
  readonly isDestroyed: () => boolean
  readonly isOnline: () => boolean
  readonly isIdleHome: () => boolean
  readonly isBusy: () => boolean
  readonly publish: () => void
  readonly run: (operation: (cloud: CloudProgressPort) => Promise<void>) => void
  readonly synchronize: (cloud: CloudProgressPort, signal: AbortSignal, reuseFresh: boolean) => Promise<string>
}

/** A deliberate lifecycle pause, not a failed synchronization. */
export class AutomaticSyncPause extends Error {
  constructor(readonly causeKind: 'background' | 'offline' | 'navigation' | 'account') {
    super(`Automatic synchronization paused: ${causeKind}`)
  }
}

const CUP_FINALIZATION_RETRY_MS = 60_000

/** Owns one account-scoped trailing request, retry timer and active cancellation. */
export class AutomaticCloudSync {
  private startupFollowupPending = false
  private followupOwner: string | undefined
  private followupReuseFresh = true
  private followupAttempts = 0
  private followupRetryAt: number | null = null
  private failureRetryAt: number | null = null
  private followupTimer: ReturnType<typeof setTimeout> | undefined
  private automaticSync: AbortController | undefined
  private cloudForeground = true

  constructor(private readonly dependencies: AutomaticCloudSyncDependencies) {}

  get foreground(): boolean { return this.cloudForeground }
  get pending(): boolean { return this.startupFollowupPending }

  pendingFor(owner: string | undefined): boolean {
    return this.startupFollowupPending && this.followupOwner === owner
  }

  activeFor(owner: string | undefined): boolean {
    return Boolean(this.automaticSync && !this.automaticSync.signal.aborted && this.followupOwner === owner)
  }

  retryAtFor(owner: string | undefined): number | null {
    return this.followupOwner === owner ? this.followupRetryAt : null
  }

  isWaiting(): boolean {
    return this.followupOwner === this.dependencies.owner() && (this.failureRetryAt ?? 0) > Date.now()
  }

  isActiveSignal(signal: AbortSignal): boolean {
    return this.automaticSync?.signal === signal
  }

  rememberStartupRetry(error: unknown): void {
    const owner = this.dependencies.owner()
    const at = syncRetryAt(error, Date.now(), 0, false)
    // Keep longer server delays across the startup-to-home transition.
    if (owner && at !== null && at > Date.now() + 1000) {
      this.followupOwner = owner
      this.followupRetryAt = at
      this.failureRetryAt = at
    }
  }

  destroy(): void {
    this.automaticSync?.abort(new Error('Synchronization stopped.'))
    this.clearFollowup()
  }

  /** Background/foreground changes never prompt or run library work off the home screen. */
  setCloudForeground(active: boolean): void {
    this.cloudForeground = active
    if (!active) this.pauseAutomaticSync()
    else this.drainStartupFollowup()
  }

  private clearFollowup(): void {
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    this.startupFollowupPending = false
    this.followupOwner = undefined
    this.followupAttempts = 0
    this.followupRetryAt = null
    this.failureRetryAt = null
    this.followupReuseFresh = true
  }

  canRunAutomaticSync(): boolean {
    return !this.dependencies.isDestroyed() && this.cloudForeground && this.dependencies.isOnline() &&
      this.dependencies.isIdleHome()
  }

  pauseAutomaticSync(): void {
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    const active = this.automaticSync
    if (!active || active.signal.aborted) return
    // Retain the request, not a captured payload or another account's credential.
    if (!this.dependencies.isDestroyed() && this.followupOwner === this.dependencies.owner()) this.startupFollowupPending = true
    const reason = this.followupOwner !== this.dependencies.owner() ? 'account' : !this.cloudForeground ? 'background'
      : !this.dependencies.isOnline() ? 'offline' : 'navigation'
    active.abort(new AutomaticSyncPause(reason))
    this.dependencies.publish()
  }

  deferAutomaticRetry(error: unknown, library: boolean, owner: string | undefined): void {
    if (this.dependencies.isDestroyed() || !owner || this.followupOwner !== owner || owner !== this.dependencies.owner()) return
    const at = syncRetryAt(error, Date.now(), this.followupAttempts, library)
    if (at === null) return
    this.followupAttempts++
    this.followupRetryAt = at
    this.failureRetryAt = at
    this.followupReuseFresh = library
    this.startupFollowupPending = true
    this.dependencies.publish()
  }

  /** Normal Cup finalization is pending work, not a failed account sync. */
  deferCupFinalization(owner: string): void {
    if (this.dependencies.isDestroyed() || owner !== this.dependencies.owner()) return
    if (this.followupOwner !== owner) this.clearFollowup()
    this.followupOwner = owner
    this.followupRetryAt = Math.max(this.followupRetryAt ?? 0, Date.now() + CUP_FINALIZATION_RETRY_MS)
    this.startupFollowupPending = true
    this.dependencies.publish()
    this.drainStartupFollowup()
  }

  /** Called after entry and on foreground/online changes; requests coalesce by owner. */

  queueAutomaticSync(reuseFresh: boolean): void {
    const owner = this.dependencies.owner()
    if (this.dependencies.isDestroyed() || !owner || !this.dependencies.canQueue()) return
    if (this.followupOwner !== owner) this.clearFollowup()
    if (!this.startupFollowupPending && !this.automaticSync) {
      this.followupAttempts = 0
      if ((this.followupRetryAt ?? 0) <= Date.now()) this.followupRetryAt = null
      this.followupReuseFresh = reuseFresh
    } else this.followupReuseFresh &&= reuseFresh
    this.followupOwner = owner
    this.startupFollowupPending = true
    this.dependencies.publish()
    this.drainStartupFollowup()
  }

  drainStartupFollowup(): void {
    if (!this.startupFollowupPending || this.dependencies.isDestroyed()) return
    if (this.followupOwner !== this.dependencies.owner()) {
      this.clearFollowup()
      this.dependencies.publish()
      return
    }
    if (this.dependencies.isBusy() || !this.canRunAutomaticSync()) return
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
    this.failureRetryAt = null
    const reuseFresh = this.followupReuseFresh
    const owner = this.followupOwner
    const active = new AbortController()
    this.automaticSync = active
    this.dependencies.run(async cloud => {
      try {
        await this.dependencies.synchronize(cloud, active.signal, reuseFresh)
        if (this.followupOwner === owner && !this.startupFollowupPending) this.clearFollowup()
      } catch (error) {
        if (active.signal.aborted) return
        this.deferAutomaticRetry(error, false, owner)
        throw error
      } finally {
        if (this.automaticSync === active) this.automaticSync = undefined
      }
    })
  }
}
