import type { CloudProgressPort } from '@/application/progression/cloudProgress'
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
  private nativePaused = false
  private count = 0
  private gifts = 0

  constructor(private readonly cloud: Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'inbox' | 'gifts'> | undefined, private readonly changed: (count: number) => void) {}

  mount(): void {
    document.addEventListener('visibilitychange', this.lifecycle)
    window.addEventListener('online', this.lifecycle)
    window.addEventListener('offline', this.lifecycle)
    window.addEventListener('trackforge:pause', this.pause)
    window.addEventListener('trackforge:resume', this.resume)
    if (this.timer === undefined) this.timer = setInterval(this.refresh, REFRESH_MS)
  }

  destroy(): void {
    this.active = false
    this.cancel()
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    document.removeEventListener('visibilitychange', this.lifecycle)
    window.removeEventListener('online', this.lifecycle)
    window.removeEventListener('offline', this.lifecycle)
    window.removeEventListener('trackforge:pause', this.pause)
    window.removeEventListener('trackforge:resume', this.resume)
    this.owner = undefined
    this.epoch = undefined
    this.last = -Infinity
    this.count = 0
    this.gifts = 0
  }

  get unread(): number { return this.count + this.gifts }

  sync(state: Pick<AppSnapshot, 'mode' | 'overlay'>): void {
    const account = this.cloud?.snapshot()
    const owner = account?.inboxAllowed ? account.userId : undefined
    const epoch = this.cloud?.accountEpoch?.()
    if (owner !== this.owner || epoch !== this.epoch) {
      this.cancel()
      this.owner = owner
      this.epoch = epoch
      this.last = -Infinity
      this.gifts = 0
      this.setUnread(0)
    }
    const active = Boolean(owner && state.mode === 'home' && state.overlay.type === 'none')
    if (!active && this.active) this.cancel()
    this.active = active
    // Navigation and lifecycle events may be frequent; only account changes reset the cooldown.
    this.refresh()
  }

  setUnread(count: number): void {
    this.count = count
    this.changed(this.unread)
  }

  invalidateGifts(): void {
    this.last = -Infinity
    this.refresh()
  }

  private async refreshGifts(signal: AbortSignal): Promise<number> {
    const list = this.cloud?.gifts
    if (!list) return 0
    const seen = new Set<string>()
    const pending = new Set<string>()
    let cursor: string | undefined
    do {
      if (signal.aborted) return 0
      const page = await list.call(this.cloud, cursor, signal)
      for (const gift of page.items) if (gift.status === 'issued') pending.add(gift.key)
      cursor = page.nextCursor
      if (cursor && seen.has(cursor)) throw new Error('Gift pagination cycle.')
      if (cursor) seen.add(cursor)
    } while (cursor)
    return pending.size
  }

  private cancel(): void {
    this.pending?.abort()
    this.pending = undefined
  }

  private readonly pause = (): void => { this.nativePaused = true; this.cancel() }
  private readonly resume = (): void => { this.nativePaused = false; this.lifecycle() }
  private readonly lifecycle = (): void => {
    if (document.hidden || !navigator.onLine || this.nativePaused) this.cancel()
    else this.refresh()
  }

  private readonly refresh = (): void => {
    const cloud = this.cloud
    const owner = this.owner
    const epoch = this.epoch
    if (!this.active || !owner || !cloud?.inbox || this.pending ||
        document.hidden || this.nativePaused || !navigator.onLine || Date.now() - this.last < REFRESH_MS) return
    if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) return
    this.last = Date.now()
    const request = new AbortController()
    this.pending = request
    const current = () => !request.signal.aborted && this.pending === request && cloud.snapshot()?.userId === owner && cloud.accountEpoch?.() === epoch
    const inbox = cloud.inbox(undefined, request.signal, true).then(page => {
      if (current()) this.setUnread(page.unread)
    }).catch(error => {
      if (!request.signal.aborted) console.error('Inbox indicator refresh failed', error)
    })
    const gifts = this.refreshGifts(request.signal).then(count => {
      if (current()) { this.gifts = count; this.changed(this.unread) }
    }).catch(error => {
      if (!request.signal.aborted) console.error('Gift indicator refresh failed', error)
    })
    void Promise.all([inbox, gifts]).finally(() => {
      if (this.pending === request) this.pending = undefined
    })
  }
}
