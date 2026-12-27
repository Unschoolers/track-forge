// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VictoryCelebration } from '@/ui/components/victoryCelebration'
import { createFinishCelebration } from '@/ui/components/finishMedal'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { addResultSheet } from '@/ui/modals/resultSheet'
import { requireFixture } from '../fixtures/requireFixture'

const mount = (): HTMLElement => {
  const overlay = document.createElement('div')
  document.body.append(overlay)
  return overlay
}

function mountResultSheet() {
  const frame = createModalFrame('Results', 'Track', undefined, 'results-modal')
  const open = addResultSheet(frame, 'Race details', document.createElement('div'), 'race-details')
  frame.footer.append(open)
  document.body.append(frame.overlay)
  const close = requireFixture(frame.overlay.querySelector<HTMLButtonElement>('[data-action="close-race-details"]'))
  return { frame, open, close }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('victory fireworks lifecycle', () => {
  it('plays gold once per run, forwards quality and cleans up on navigation', () => {
    const lifecycle = new VictoryCelebration()
    const overlay = mount()
    overlay.append(createFinishCelebration('GOLD'))
    const stop = vi.fn()
    const play = vi.fn(() => stop)
    const detach = lifecycle.attach(overlay, 1, 'low', play)
    const layer = overlay.querySelector('.results-victory-fireworks')
    expect(layer?.getAttribute('aria-hidden')).toBe('true')
    expect(play).toHaveBeenCalledWith(layer, 'low')
    detach()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(overlay.querySelector('.results-victory-fireworks')).toBeNull()
    lifecycle.attach(overlay, 1, 'high', play)()
    expect(play).toHaveBeenCalledTimes(1)
    lifecycle.attach(overlay, 2, 'high', play)()
    expect(play).toHaveBeenCalledTimes(2)
  })

  it('waits for a late gold medal, ignores silver, and stops when splits replace the medal', async () => {
    const lifecycle = new VictoryCelebration()
    const overlay = mount()
    overlay.append(createFinishCelebration('SILVER'))
    const stop = vi.fn()
    const play = vi.fn(() => stop)
    const detach = lifecycle.attach(overlay, 3, 'medium', play)
    expect(play).not.toHaveBeenCalled()
    overlay.replaceChildren(createFinishCelebration('GOLD'))
    await Promise.resolve()
    expect(play).toHaveBeenCalledTimes(1)
    overlay.replaceChildren()
    await Promise.resolve()
    expect(stop).toHaveBeenCalledTimes(1)
    overlay.append(createFinishCelebration('GOLD'))
    await Promise.resolve()
    expect(play).toHaveBeenCalledTimes(1)
    detach()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('stops the existing fireworks when Race details hides the medal and does not replay on Back', async () => {
    const { frame, open, close } = mountResultSheet()
    frame.body.append(createFinishCelebration('GOLD'))
    const stop = vi.fn()
    const play = vi.fn(() => stop)
    const detach = new VictoryCelebration().attach(frame.overlay, 4, 'medium', play)
    expect(play).toHaveBeenCalledOnce()

    open.click()
    await Promise.resolve()
    expect(stop).toHaveBeenCalledOnce()
    expect(frame.overlay.querySelector('.results-victory-fireworks')).toBeNull()

    close.click()
    await Promise.resolve()
    expect(play).toHaveBeenCalledOnce()
    detach()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('starts a late gold celebration only after its summary becomes visible', async () => {
    const { frame, open, close } = mountResultSheet()
    const play = vi.fn(() => vi.fn())
    const detach = new VictoryCelebration().attach(frame.overlay, 5, 'medium', play)

    open.click()
    frame.body.append(createFinishCelebration('GOLD'))
    await Promise.resolve()
    expect(play).not.toHaveBeenCalled()

    close.click()
    await Promise.resolve()
    expect(play).toHaveBeenCalledOnce()
    detach()
  })

  it('respects reduced motion even on gold', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const overlay = mount()
    overlay.append(createFinishCelebration('GOLD'))
    const play = vi.fn(() => vi.fn())
    new VictoryCelebration().attach(overlay, 4, 'high', play)()
    expect(play).not.toHaveBeenCalled()
    expect(overlay.querySelector('.results-victory-fireworks')).toBeNull()
  })
})
