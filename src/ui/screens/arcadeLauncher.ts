import type { AppSnapshot } from '@/application/appState'
import type { ArcadeClient } from '@/application/playground/arcadeClient'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { ArcadeCard } from '@/domain/playground/arcade'
import type { UiControllerPort } from '../uiHostPorts'
import type { ArcadePanel } from '../playground/arcadePanel'
import type { UpdateArcade } from './homeActions'

const REFRESH_MS = 60_000
const MAX_TIMER_MS = 2_147_483_647

/** Only mounted Home screens request discovery. Course data, rules and overlays stay on demand. */
export class ArcadeLauncher {
  private client?: ArcadeClient
  private cards: readonly ArcadeCard[] = []
  private expires = 0
  private nextChange = 0
  panel?: ArcadePanel

  bind(update: UpdateArcade, cloud: CloudProgressPort | undefined, controller: Pick<UiControllerPort, 'dispatch'>, state: AppSnapshot) {
    if (state.mode !== 'home' || !cloud?.arcade) return
    const account = cloud.snapshot()
    if (!account || account.rehearsal) return
    const abort = new AbortController()
    const idle = state.overlay.type === 'none'
    let loading: Promise<void> | undefined
    let wake: ReturnType<typeof setTimeout> | undefined

    const enter = async () => {
      await refresh()
      const { ArcadePanel } = await import('../playground/arcadePanel')
      const client = this.client
      const card = this.cards[0]
      if (abort.signal.aborted || !client?.active() || !card) return
      this.panel = new ArcadePanel(client, this.cards)
      controller.dispatch({ type: 'open-arcade', card })
    }
    const draw = () => {
      if (!abort.signal.aborted) update(this.client?.active() ? this.cards.length : 0, enter)
    }
    const refresh = () => {
      if (!idle || document.hidden || abort.signal.aborted) return
      if (this.client?.active() && Date.now() < this.expires) return
      loading ??= this.discover(cloud, abort.signal).then(() => {
        draw()
        scheduleWake()
      }).finally(() => { loading = undefined })
      return loading
    }
    const scheduleWake = () => {
      clearTimeout(wake)
      if (!idle || abort.signal.aborted || !this.nextChange || !this.client?.active()) return
      const delay = Math.max(0, this.nextChange - Date.now())
      wake = setTimeout(() => {
        if (Date.now() < this.nextChange) scheduleWake()
        else {
          this.nextChange = 0
          void refresh()
        }
      }, Math.min(delay, MAX_TIMER_MS))
    }

    draw()
    if (!idle) return () => abort.abort()
    if (!refresh()) scheduleWake()
    const resume = () => { void refresh() }
    document.addEventListener('visibilitychange', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      clearTimeout(wake)
      abort.abort()
    }
  }

  private async discover(cloud: CloudProgressPort, signal: AbortSignal) {
    try {
      const client = await cloud.arcade?.()
      if (signal.aborted || !client?.active()) return
      const { live, refreshAfterMs } = await client.discovery(signal)
      if (signal.aborted || !client.active()) return
      this.client = client
      this.cards = live
      const now = Date.now()
      this.nextChange = refreshAfterMs === undefined ? 0 : now + refreshAfterMs
      this.expires = now + Math.min(REFRESH_MS, refreshAfterMs ?? REFRESH_MS)
    } catch (error) {
      if (!signal.aborted) {
        this.cards = []
        this.nextChange = 0
        console.warn('Arcade discovery unavailable.', error)
      }
    }
  }

  invalidate() { this.expires = 0 }
}
