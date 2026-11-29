// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachTitleReveal } from '@/ui/components/titleReveal'

function mount(reduced = false) {
  const remove = vi.fn()
  const add = vi.fn()
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: reduced && query.includes('reduced-motion'),
    addEventListener: add, removeEventListener: remove,
  })))
  const title = document.createElement('section')
  title.dataset.graphicsQuality = 'low'
  const scan = document.createElement('span')
  scan.className = 'title-screen__forge-scan'
  title.append(scan)
  document.body.append(title)
  return { title, scan, add, remove }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('title construction reveal', () => {
  it('completes immediately for reduced motion without attaching optics or listeners', () => {
    const { title, scan, add } = mount(true)
    const dispose = attachTitleReveal(title)
    expect(title.dataset.reveal).toBe('complete')
    expect(scan.dataset.titleOptics).toBeUndefined()
    expect(add).not.toHaveBeenCalled()
    dispose()
  })

  it('finishes the low-quality construction and releases preference listeners', () => {
    const { title, scan, remove } = mount()
    const dispose = attachTitleReveal(title)
    expect(title.dataset.reveal).toBe('playing')
    expect(scan.dataset.titleOptics).toBeUndefined()
    scan.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'title-sparks' }))
    expect(title.dataset.reveal).toBe('playing')
    scan.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'title-scan' }))
    expect(title.dataset.reveal).toBe('complete')
    expect(remove).toHaveBeenCalledTimes(3)
    dispose()
    expect(remove).toHaveBeenCalledTimes(3)
  })

  it('cancels safely when entering the game before the construction finishes', () => {
    const { title, scan, remove } = mount()
    const dispose = attachTitleReveal(title)
    dispose()
    scan.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'title-scan' }))
    expect(title.dataset.reveal).toBe('complete')
    expect(scan.dataset.titleOptics).toBeUndefined()
    expect(remove).toHaveBeenCalledTimes(3)
  })
})
