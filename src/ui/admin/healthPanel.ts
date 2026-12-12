import { adminStatus } from './adminComponents'
import { button, createUiSurface, element } from '@/ui/dom'

type HealthReply = { status?: unknown; checkedAt?: unknown }

export function createHealthPanel(request: (body?: Record<string, unknown>) => Promise<unknown>, isCurrent: () => boolean): HTMLElement {
  const panel = createUiSurface('section', 'admin-health-panel', 'dense')
  const heading = element('h2', '', 'Service health')
  const state = element('p', 'admin-health-state', 'Not checked yet.')
  state.setAttribute('role', 'status')
  const details = element('p', 'admin-muted', '')
  const refresh = button('Check health', 'admin-health-refresh', () => { void check() }, 'tf-menu-action')
  panel.append(heading, state, details, refresh)

  async function check(): Promise<void> {
    if (!isCurrent()) return
    refresh.disabled = true
    state.textContent = 'Checking…'
    details.textContent = ''
    const started = performance.now()
    try {
      const result = await request() as HealthReply
      const latency = Math.max(0, Math.round(performance.now() - started))
      if (!isCurrent()) return
      if (result.status !== 'ok' || typeof result.checkedAt !== 'number' || !Number.isFinite(result.checkedAt)) throw new Error('Invalid health response.')
      state.replaceChildren(adminStatus('API reachable', 'healthy'))
      details.textContent = `Latency: ${latency} ms · Last checked: ${new Date(result.checkedAt).toLocaleString()}`
    } catch (error) {
      if (!isCurrent()) return
      state.textContent = error instanceof Error ? error.message : 'Health check failed.'
      details.textContent = `Last checked: ${new Date().toLocaleString()}`
    } finally {
      if (isCurrent()) refresh.disabled = false
    }
  }
  void check()
  return panel
}
