// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachLightingArtwork, createLightingToggle, updateLightingToggle } from '@/ui/components/lightingToggle'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('race lighting toggle', () => {
  it.each(['day', 'night'] as const)('renders one native button and selects the opposite of %s', lighting => {
    const select = vi.fn()
    const toggle = createLightingToggle(lighting, select)
    expect(toggle.textContent).toBe(lighting === 'day' ? 'Day' : 'Night')
    expect(toggle.getAttribute('aria-pressed')).toBe(String(lighting === 'night'))
    toggle.click()
    expect(select).toHaveBeenCalledWith(lighting === 'day' ? 'night' : 'day')
  })

  it('crossfades a lighting transition with bounded optical updates and stops', async () => {
    const lighting = 'night' as const
    const toggle = createLightingToggle(lighting, vi.fn())
    toggle.dataset.lightingTransition = 'true'
    const update = vi.fn()
    const destroy = vi.fn()
    let nextFrame: FrameRequestCallback | undefined
    const raf = vi.fn((callback: FrameRequestCallback) => { nextFrame = callback; return 1 })
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const createGlass = vi.fn(() => ({ update, destroy }))
    const cleanup = attachLightingArtwork(toggle, true, async () => ({ createGlass }))
    await Promise.resolve()
    const [base, overlay] = toggle.querySelectorAll<HTMLElement>('.lighting-frame')
    expect(createGlass).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({ refraction: 32, curvature: 2, ior: 1.6 }))
    expect(toggle.querySelector('.lighting-reflection')?.getAttribute('aria-hidden')).toBe('true')
    const startLight = toggle.style.getPropertyValue('--glass-light-x')
    expect(base?.dataset.skyFrame).toBe('day:11')
    nextFrame?.(100)
    nextFrame?.(700)
    expect(base?.dataset.skyFrame).toBe(lighting + ':4')
    expect(Number(overlay?.style.opacity)).toBeCloseTo(0.4)
    const midLight = toggle.style.getPropertyValue('--glass-light-x')
    expect(midLight).not.toBe(startLight)
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ lightAngle: 90 }))
    nextFrame?.(1600)
    expect(base?.dataset.skyFrame).toBe(lighting + ':11')
    expect(toggle.textContent).toBe('Night')
    expect(toggle.style.getPropertyValue('--glass-light-x')).toBe('82%')
    expect(raf).toHaveBeenCalledTimes(3)
    expect(update).toHaveBeenCalledTimes(2)
    cleanup()
    expect(destroy).toHaveBeenCalledOnce()
    expect(toggle.dataset.lightingArt).toBeUndefined()
    expect(toggle.style.getPropertyValue('--glass-light-x')).toBe('')
    expect(toggle.style.getPropertyValue('--glass-ambient')).toBe('')
  })

  it('updates an already mounted lighting lens without recreating it', async () => {
    const toggle = createLightingToggle('day', vi.fn())
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const update = vi.fn()
    const destroy = vi.fn()
    const createGlass = vi.fn(() => ({ update, destroy }))
    const cleanup = attachLightingArtwork(toggle, true, async () => ({ createGlass }))
    await Promise.resolve()
    updateLightingToggle(toggle, 'night')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(toggle.textContent).toBe('Night')
    expect(createGlass).toHaveBeenCalledOnce()
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ lightAngle: 120 }))
    expect(destroy).not.toHaveBeenCalled()
    cleanup()
  })

  it('skips motion and ignores a late library load after disposal', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const raf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    const createGlass = vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() }))
    const toggle = createLightingToggle('night', vi.fn())
    toggle.dataset.lightingTransition = 'true'
    const cleanup = attachLightingArtwork(toggle, false, async () => ({ createGlass }))
    await Promise.resolve()
    expect(toggle.textContent).toBe('Night')
    expect(raf).not.toHaveBeenCalled()
    cleanup()
    const late = attachLightingArtwork(toggle, false, async () => ({ createGlass }))
    late()
    await Promise.resolve()
    expect(createGlass).toHaveBeenCalledOnce()
  })
})
