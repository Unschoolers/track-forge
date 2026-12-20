// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { StudioContent } from '@/domain/contentStudio/catalog'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { racerArtwork } from '@/presentation/racerArtwork'
import { createStudioCollectiblePreview } from '@/ui/admin/contentStudio/collectiblePreview'

const base: StudioContent = { id: 'test', kind: 'racer-card', label: 'Test', car: 'blue', rarity: 'Legendary', artwork: { type: 'upload', dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 } }

describe('studio collectible preview', () => {
  it('shows the same upload in both card crops without a driver or reward controls', () => {
    const root = createStudioCollectiblePreview({ ...base, kind: 'card-background' })
    expect(Array.from(root.querySelectorAll('figcaption'), label => label.textContent)).toEqual(['Cup', 'Season Pass'])
    const images = Array.from(root.querySelectorAll('img'), image => image.getAttribute('src'))
    expect(images).toEqual(['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA'])
    expect(root.querySelector('button, .racer-reveal, .topper-marker')).toBeNull()
  })
  it('shows the collected card by default and offers a separate simulated reveal', () => {
    const root = createStudioCollectiblePreview(base)
    const card = root.querySelector<HTMLElement>('.racer-card-preview .racer-reveal-card')
    if (!card) throw new Error('Missing collection preview')
    expect(card.dataset.rarity).toBe('Legendary')
    expect(card.dataset.revealed).toBe('true')
    expect(card.querySelector('.collection-card-scene')).not.toBeNull()
    expect(card.querySelector('img')?.getAttribute('src')).toBe(base.artwork.type === 'upload' && base.artwork.dataUrl)
    expect(card.querySelector('.racer-card-rank')?.textContent).toBe('World #1')
    expect(root.textContent).not.toContain('Blue Racer')
    expect(root.querySelector('[data-action="racer-reveal-equip"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('[data-action="studio-replay-reveal"]')?.click()
    expect(root.querySelector('.studio-replay .racer-reveal-card')?.getAttribute('data-revealed')).toBe('false')
    expect(root.querySelector('.studio-replay')?.textContent).toContain('Simulated reward reveal')
    expect(card.dataset.revealed).toBe('true')
  })
  it('ignores an artwork override for a real reward', () => {
    const reward = { kind: 'avatar', car: 'blue', rarity: 'Rare', revealed: false, preview: false, outfitId: 'blue:test', label: 'Test' } as const
    const reveal = createRewardReveal(reward, () => {}, undefined, false, { fullscreen: false, neutral: false, artworkOverride: 'data:image/png;base64,AAAA' })
    expect(reveal.querySelector('img')?.getAttribute('src')).toBe(racerArtwork('blue', 'Rare'))
    reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-skip"]')?.click()
    expect(reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.textContent).toBe('Continue')
  })
  it('uses the portrait and reveal for avatars', () => {
    const root = createStudioCollectiblePreview({ ...base, kind: 'avatar', rarity: 'Rare' })
    expect(root.querySelector<HTMLElement>('.racer-portrait')?.dataset.rarity).toBe('Rare')
    expect(root.querySelector('.racer-portrait img')?.getAttribute('src')).toBe(base.artwork.type === 'upload' && base.artwork.dataUrl)
  })
  it('shows the topper on the production stationary car and labels the preview', () => {
    const root = createStudioCollectiblePreview({ ...base, kind: 'topper' })
    const context = root.querySelector('.studio-topper-context')
    expect(context?.getAttribute('aria-label')).toContain('preview only')
    expect(context?.querySelector('.topper-preview-race-marker .topper-marker')?.getAttribute('style')).toContain('data:image/png')
    expect(context?.querySelector<HTMLImageElement>('.topper-preview-car')?.getAttribute('src')).toBeTruthy()
    expect(context?.querySelector<HTMLElement>('.topper-preview-track')?.style.getPropertyValue('--mount-top')).not.toBe('')
    expect(root.textContent).toContain('Preview only')
  })
  it('uses the in-game reaction stage and renderer', () => {
    const root = createStudioCollectiblePreview({ ...base, kind: 'reaction' })
    expect(root.querySelector('.nearby-reaction-stage .race-reaction.nearby-reaction-emoji')).not.toBeNull()
    expect(root.textContent).toContain('Preview only')
  })
  it('preserves the bundled topper atlas sizing', () => {
    const onTopperColor = vi.fn()
    const root = createStudioCollectiblePreview({ ...base, id: 'game:topper:flame', kind: 'topper', artwork: { type: 'bundled' } }, { onTopperColor })
    const original = root.querySelector<HTMLElement>('.topper-marker')?.style.backgroundPosition
    expect(root.querySelector<HTMLElement>('.topper-marker')?.style.backgroundSize).not.toBe('100% 100%')
    root.querySelector<HTMLButtonElement>('[aria-label="gold topper color"]')?.click()
    expect(onTopperColor).toHaveBeenCalledWith('gold')
    expect(root.querySelector<HTMLElement>('.topper-marker')?.style.backgroundPosition).not.toBe(original)
    expect(root.querySelectorAll('.topper-marker')).toHaveLength(2)
  })
  it('keeps a static first frame when reduced motion is requested', () => {
    const css = readFileSync('src/ui/admin/contentStudio/collectiblePreview.css', 'utf8')
    expect(css).toMatch(/animation:\s*none/)
    expect(readFileSync('src/ui/admin/contentStudio/collectiblePreview.ts', 'utf8')).toContain('prefers-reduced-motion: no-preference')
    const root = createStudioCollectiblePreview({ ...base, kind: 'topper' })
    expect(root.querySelector<HTMLElement>('.topper-marker')?.style.backgroundSize).toBe('100% 100%')
    expect(root.querySelector<HTMLElement>('.topper-marker')?.style.backgroundPosition).toBe('0% 0%')
  })
  it.each([[9, 3], [16, 4], [4, 4]])('renders %i frames in %i columns', (frames, columns) => {
    const root = createStudioCollectiblePreview({ ...base, kind: 'reaction', frames, columns, fps: 8 })
    const node = root.querySelector<HTMLElement>('.race-reaction')
    expect(node?.style.backgroundSize).toBe(`${columns * 100}% ${Math.ceil(frames / columns) * 100}%`)
    expect(node?.querySelector('style')?.textContent).toContain(`background-position: 100% ${frames === columns ? 0 : 100}%`)
  })
})
