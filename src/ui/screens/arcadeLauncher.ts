import type { AppSnapshot } from '@/application/appState'
import type { ArcadeClient } from '@/application/playground/arcadeClient'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { ArcadeCard } from '@/domain/playground/arcade'
import type { UiControllerPort } from '../uiHostPorts'
import type { ArcadePanel } from '../playground/arcadePanel'
import { createMenuAction } from '../menu/menuControls'

const REFRESH_MS = 60_000

/** Only mounted Home screens request discovery. Course data, rules and overlays stay on demand. */
export class ArcadeLauncher {
  private client?: ArcadeClient
  private cards: readonly ArcadeCard[] = []
  private expires = 0
  panel?: ArcadePanel

  bind(screen: HTMLElement, cloud: CloudProgressPort | undefined, controller: Pick<UiControllerPort, 'dispatch'>, state: AppSnapshot) {
    const modes = screen.querySelector<HTMLElement>('.home-modes')
    if (state.mode !== 'home' || !modes || !cloud?.arcade || !cloud.snapshot() || cloud.snapshot()?.rehearsal || state.overlay.type !== 'none') return
    const abort = new AbortController()
    const open = createMenuAction('Arcade', 'home-arcade', () => void enter())
    const draw = () => {
      if (abort.signal.aborted) return
      if (this.client?.active() && this.cards.length) modes.append(open)
      else open.remove()
    }
    let loading = false
    const refresh = () => {
      if (loading || document.hidden || (this.client?.active() && Date.now() < this.expires)) return
      loading = true
      void this.discover(cloud, abort.signal).then(draw).finally(() => { loading = false })
    }
    draw()
    refresh()
    document.addEventListener('visibilitychange', refresh)
    const launcher = this
    async function enter() {
      if (open.disabled) return
      open.disabled = true
      try {
        const { ArcadePanel } = await import('../playground/arcadePanel')
        const client = launcher.client
        const card = launcher.cards[0]
        if (abort.signal.aborted || !client?.active() || !card) return
        launcher.panel = new ArcadePanel(client, launcher.cards)
        controller.dispatch({ type: 'open-arcade', card })
      } catch (error) {
        console.error('Could not open Arcade.', error)
        open.textContent = 'Retry Arcade'
      } finally {
        open.disabled = false
      }
    }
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
