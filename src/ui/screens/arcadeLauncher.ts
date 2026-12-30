import type { AppSnapshot } from '@/application/appState'
import type { ArcadeClient } from '@/application/playground/arcadeClient'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { ArcadeCard } from '@/domain/playground/arcade'
import type { UiControllerPort } from '../uiHostPorts'
import type { ArcadePanel } from '../playground/arcadePanel'
import type { UpdateArcade } from './homeActions'

const REFRESH_MS = 60_000

/** Only mounted Home screens request discovery. Course data, rules and overlays stay on demand. */
export class ArcadeLauncher {
  private client?: ArcadeClient
  private cards: readonly ArcadeCard[] = []
  private expires = 0
  panel?: ArcadePanel

  bind(update: UpdateArcade, cloud: CloudProgressPort | undefined, controller: Pick<UiControllerPort, 'dispatch'>, state: AppSnapshot) {
    if (state.mode !== 'home' || !cloud?.arcade) return
    const account = cloud.snapshot()
    if (!account || account.rehearsal) return
    const abort = new AbortController()
    const enter = async () => {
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
    draw()
    if (state.overlay.type !== 'none') return () => abort.abort()
    let loading = false
    const refresh = () => {
      if (loading || document.hidden || (this.client?.active() && Date.now() < this.expires)) return
      loading = true
      void this.discover(cloud, abort.signal).then(draw).finally(() => { loading = false })
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      abort.abort()
    }
  }

  private async discover(cloud: CloudProgressPort, signal: AbortSignal) {
    try {
      const client = await cloud.arcade?.()
      if (signal.aborted || !client?.active()) return
      const cards = await client.catalog(signal)
      if (signal.aborted || !client.active()) return
      this.client = client
      this.cards = cards
      this.expires = Date.now() + REFRESH_MS
    } catch (error) {
      if (!signal.aborted) {
        this.cards = []
        console.warn('Arcade discovery unavailable.', error)
      }
    }
  }

  invalidate() { this.expires = 0 }
}
