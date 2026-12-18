// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createBundledTopperVisual, createTopperColorSelector, copyBundledTopperArtwork } from '@/ui/admin/contentStudio/studioBundledTopper'

describe('bundled topper studio adapter', () => {
  it('renders known toppers and rejects unknown IDs', () => {
    expect(createBundledTopperVisual('game:topper:star')?.matches('.topper-marker')).toBe(true)
    expect(createBundledTopperVisual('unknown')).toBeUndefined()
  })

  it('selects a named color and updates accessible state', () => {
    const change = vi.fn()
    const group = createTopperColorSelector('cyan', change)
    const buttons = group.querySelectorAll('button')
    expect(buttons).toHaveLength(6)
    expect(group.querySelector('[aria-label="cyan topper color"]')?.getAttribute('aria-pressed')).toBe('true')
    const pink = group.querySelector<HTMLButtonElement>('[aria-label="pink topper color"]')
    pink?.click()
    expect(change).toHaveBeenCalledWith('pink')
    expect(pink?.getAttribute('aria-pressed')).toBe('true')
    expect(group.querySelector('[aria-label="cyan topper color"]')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('rejects unknown artwork before loading the atlas', async () => {
    await expect(copyBundledTopperArtwork('unknown')).rejects.toThrow('No bundled artwork')
  })
})
