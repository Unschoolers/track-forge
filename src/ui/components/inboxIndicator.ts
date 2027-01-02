import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { MAX_UNREAD_COUNT, type InboxBadge } from '@/domain/progression/inbox'
import type { AppSnapshot } from '@/application/appState'

const REFRESH_MS = 300_000

/** Account-scoped, idle-home-only refresh; no work on a race/render tick. */
export class InboxIndicator {
  private owner: string | undefined
  private epoch: number | undefined
  private pending: AbortController | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private last = -Infinity
  private active = false
  private home = false
  private refreshRequested = false
  private forcedPending = false
  private backgrounded = false
  private nativePaused = false
  private count = 0
  private gifts = 0
  private friends = 0

  constructor(private readonly cloud: Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'inboxBadge'> | undefined, private readonly changed: (count: number, pendingFriends: number) => void) {}

  mount(): void {
    this.backgrounded = document.hidden
    document.addEventListener('visibilitychange', this.lifecycle)
    window.addEventListener('trackforge:notification-refresh', this.invalidate)
    window.addEventListener('online', this.lifecycle)
    window.addEventListener('offline', this.lifecycle)
    window.addEventListener('trackforge:pause', this.pause)
    window.addEventListener('trackforge:resume', this.resume)
    if (this.timer === undefined) this.timer = setInterval(this.refresh, REFRESH_MS)
  }

  destroy(): void {
    this.active = false
    this.home = false
    this.cancel()
    this.refreshRequested = false
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    document.removeEventListener('visibilitychange', this.lifecycle)
    window.removeEventListener('trackforge:notification-refresh', this.invalidate)
    window.removeEventListener('online', this.lifecycle)
    window.removeEventListener('offline', this.lifecycle)
    window.removeEventListener('trackforge:pause', this.pause)
    window.removeEventListener('trackforge:resume', this.resume)
    this.owner = undefined
    this.epoch = undefined
    this.last = -Infinity
    this.count = 0
    this.gifts = 0
    this.friends = 0
  }

  get unread(): number { return this.count + this.gifts }
  get pendingFriends(): number { return this.friends }

  sync(state: Pick<AppSnapshot, 'mode' | 'overlay'>): void {
    const account = this.cloud?.snapshot()
    const owner = account?.inboxAllowed ? account.userId : undefined
    const epoch = this.cloud?.accountEpoch?.()
    if (owner !== this.owner || epoch !== this.epoch) {
      this.cancel()
      this.owner = owner
      this.epoch = epoch
      this.last = -Infinity
      this.refreshRequested = false
      this.gifts = 0
      this.friends = 0
      this.setUnread(0)
    }
    this.home = Boolean(owner && state.mode === 'home' && state.overlay.type !== 'inbox' && state.overlay.type !== 'friends')
    const active = this.home && state.overlay.type === 'none'
    if (state.overlay.type === 'inbox' && this.active) {
      // The full Inbox load owns the count until it closes; do not overwrite
      // its acknowledged count with an older in-flight badge response.
      this.cancel()
      this.refreshRequested = false
      this.last = -Infinity
    } else if (!this.home || (!active && this.active && !this.forcedPending)) this.cancel()
    this.active = active
    // Routine navigation retains the cooldown; an actual foreground transition or tap invalidates it.
    this.refresh()
  }

  setUnread(count: number): void {
    this.count = count
    this.changed(this.unread, this.pendingFriends)
  }

  setPendingFriends(count: number): void {
    this.friends = Math.min(MAX_UNREAD_COUNT, count)
    this.changed(this.unread, this.pendingFriends)
  }

  invalidateGifts(): void {
    this.last = -Infinity
    this.refresh()
  }

  private applyBadge({ unread, pendingGiftCount, pendingFriendCount }: InboxBadge): void {
    if (unread !== undefined) this.count = unread
    if (pendingGiftCount !== undefined) this.gifts = pendingGiftCount
    if (pendingFriendCount !== undefined) this.friends = pendingFriendCount
    this.changed(this.unread, this.pendingFriends)
  }

  private cancel(): void {
    this.pending?.abort()
    this.pending = undefined
    if (this.forcedPending) {
      this.refreshRequested = true
      this.last = -Infinity
    }
    this.forcedPending = false
  }

  private readonly invalidate = (): void => {
    this.last = -Infinity
    this.refreshRequested = true
    this.refresh()
  }

  private readonly pause = (): void => { this.nativePaused = true; this.lifecycle() }
  private readonly resume = (): void => { this.nativePaused = false; this.lifecycle() }
  private readonly lifecycle = (): void => {
    if (document.hidden || this.nativePaused) {
      this.backgrounded = true
      this.cancel()
    } else if (!navigator.onLine) this.cancel()
    else if (this.backgrounded) {
      this.backgrounded = false
      this.invalidate()
    } else this.refresh()
  }

  private canRefresh(): boolean {
    return (this.active || (this.home && this.refreshRequested)) && !this.pending &&
      !document.hidden && !this.nativePaused && navigator.onLine && Date.now() - this.last >= REFRESH_MS
  }

  private readonly refresh = (): void => {
    const cloud = this.cloud
    const owner = this.owner
    const epoch = this.epoch
    if (!owner || !cloud?.inboxBadge || !this.canRefresh()) return
    if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) return
    this.last = Date.now()
    this.forcedPending = this.refreshRequested
    this.refreshRequested = false
    const request = new AbortController()
    this.pending = request
    const current = () => !request.signal.aborted && this.pending === request && cloud.snapshot()?.userId === owner && cloud.accountEpoch?.() === epoch
    void cloud.inboxBadge(request.signal).then(badge => {
      if (current()) this.applyBadge(badge)
    }).catch(error => {
      if (!request.signal.aborted) console.error('Inbox indicator refresh failed', error)
    }).finally(() => {
      if (this.pending === request) {
        this.pending = undefined
        this.forcedPending = false
        if (this.refreshRequested) this.refresh()
      }
    })
  }
}
