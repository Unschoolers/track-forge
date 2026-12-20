// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { FORGE_PASS } from '@/domain/progression/forgePass'
import { createForgeRehearsalControls } from '@/ui/modals/forgeRehearsalControls'

function action(panel: HTMLElement, id: string): HTMLButtonElement {
  const button = panel.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)
  if (!button) throw new Error(`Missing action ${id}`)
  return button
}

describe('season rehearsal controls', () => {
  it('starts only on request and exposes launch reset information', async () => {
    const start = vi.fn(async () => {})
    const panel = createForgeRehearsalControls({ active: false, start }, 0)
    expect(panel.textContent).toContain('reset at launch')
    expect(panel.textContent).toContain('Live ownership stays unchanged')
    expect(start).not.toHaveBeenCalled()
    action(panel, 'start-season-rehearsal').click()
    expect(start).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(panel.hasAttribute('aria-busy')).toBe(false))
    expect(panel.querySelector('[data-action="advance-season-rehearsal"]')).toBeNull()
  })

  it('disables advancement at the final level while permitting reset', async () => {
    const advance = vi.fn(async () => {})
    const close = vi.fn(async () => {})
    const panel = createForgeRehearsalControls({ active: true, advance, close }, FORGE_PASS.levels)
    action(panel, 'advance-season-rehearsal').click()
    expect(advance).not.toHaveBeenCalled()
    action(panel, 'close-season-rehearsal').click()
    expect(close).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(panel.hasAttribute('aria-busy')).toBe(false))
    expect(action(panel, 'advance-season-rehearsal').disabled).toBe(true)
  })

  it('prevents overlapping commands and lets a failed command be retried', async () => {
    let reject = (_error: Error) => {}
    const pending = new Promise<void>((_resolve, fail) => { reject = fail })
    const advance = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(undefined)
    const close = vi.fn(async () => {})
    const panel = createForgeRehearsalControls({ active: true, advance, close }, 2)
    action(panel, 'advance-season-rehearsal').click()
    expect(panel.getAttribute('aria-busy')).toBe('true')
    action(panel, 'close-season-rehearsal').click()
    expect(close).not.toHaveBeenCalled()
    reject(new Error('Connection lost'))
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')?.textContent).toBe('Connection lost'))
    expect(action(panel, 'advance-season-rehearsal').disabled).toBe(false)
    action(panel, 'advance-season-rehearsal').click()
    await vi.waitFor(() => expect(panel.hasAttribute('aria-busy')).toBe(false))
    expect(advance).toHaveBeenCalledTimes(2)
  })
})
