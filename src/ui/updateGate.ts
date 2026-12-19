import type { UpdateInfo, UpdateProvider } from '@/application/updates/updateProvider'
import { hasPendingUpdateWrites, subscribeUpdateWrites } from '@/application/updates/updatePersistenceGate'

const CHECK_INTERVAL = 5 * 60_000

/** Keep verified release metadata through network outages, but never interrupt
 * an active race/editor or prevent offline local play. */
export class UpdateGate {
  available: UpdateInfo | null = null
  private pending = false
  private unavailable = false
  private lastCheck = Number.NEGATIVE_INFINITY
  private generation = 0
  private timer: number | undefined
  private mounted = false
  private unsubscribeWrites: (() => void) | undefined

  constructor(private readonly provider: UpdateProvider | undefined,
    private readonly isHome: () => boolean, private readonly changed: () => void) {}

  get required(): UpdateInfo | null {
    return this.isHome() && navigator.onLine && !this.unavailable && !hasPendingUpdateWrites() ? this.available : null
  }

  mount(): void {
    if (!this.provider || this.mounted) return
    this.mounted = true
    this.unsubscribeWrites = subscribeUpdateWrites(() => { if (this.available) this.changed() })
    window.addEventListener('online', this.connectivity)
    window.addEventListener('offline', this.connectivity)
    document.addEventListener('visibilitychange', this.visible)
    this.timer = window.setInterval(() => this.check(), CHECK_INTERVAL)
  }

  destroy(): void {
    this.mounted = false
    this.unsubscribeWrites?.()
    this.unsubscribeWrites = undefined
    this.generation++
    this.available = null
    this.pending = false
    this.unavailable = false
    this.lastCheck = Number.NEGATIVE_INFINITY
    window.removeEventListener('online', this.connectivity)
    window.removeEventListener('offline', this.connectivity)
    document.removeEventListener('visibilitychange', this.visible)
    if (this.timer !== undefined) window.clearInterval(this.timer)
    this.timer = undefined
  }

  check(): void {
    if (!this.provider || !this.mounted || !this.isHome() || !navigator.onLine || this.pending) return
    const now = Date.now()
    if (now - this.lastCheck < CHECK_INTERVAL) return
    this.lastCheck = now
    this.pending = true
    const generation = this.generation
    void this.provider.check().then(update => {
      if (!this.mounted || generation !== this.generation) return
      const previous = this.required?.version
      const wasUnavailable = this.unavailable
      this.unavailable = false
      this.available = update
      if (wasUnavailable || previous !== this.required?.version) this.changed()
    }).catch((error: unknown) => {
      if (!this.mounted || generation !== this.generation) return
      this.unavailable = true
      console.error('Track Forge automatic update check failed:', error)
      this.changed()
    }).finally(() => {
      if (generation === this.generation) this.pending = false
    })
  }

  private readonly connectivity = () => {
    this.lastCheck = Number.NEGATIVE_INFINITY
    this.changed()
    this.check()
  }

  private readonly visible = () => {
    if (document.visibilityState === 'visible') this.check()
  }
}
