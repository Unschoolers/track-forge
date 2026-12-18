// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { StudioContent } from '@/domain/contentStudio/catalog'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { racerArtwork } from '@/presentation/racerArtwork'
import { createStudioCollectiblePreview } from '@/ui/admin/contentStudio/collectiblePreview'

const base: StudioContent = { id: 'test', kind: 'racer-card', label: 'Test', car: 'blue', rarity: 'Legendary', artwork: { type: 'upload', dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 } }

describe('studio collectible preview', () => {
  it('uses the production card reveal with the selected rarity and artwork without equip', () => {
    const root = createStudioCollectiblePreview(base)
    const card = root.querySelector<HTMLElement>('.racer-reveal-card')
    expect(card).not.toBeNull()
    if (!card) throw new Error('Missing reveal card')
    expect(card.dataset.rarity).toBe('Legendary')
    expect(card.querySelector('img')?.getAttribute('src')).toBe(base.artwork.type === 'upload' && base.artwork.dataUrl)
    expect(root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden ?? true).toBe(true)
    expect(root.textContent).toContain('Simulated reward reveal')
    root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-skip"]')?.click()
    expect(card.dataset.revealed).toBe('true')
    expect(root.textContent).toContain('Preview only')
    expect(root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.textContent).toBe('Replay reveal')
    root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
    expect(root.querySelector<HTMLElement>('.racer-reveal-card')?.dataset.revealed).toBe('false')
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
  it('preserves the bundled topper atlas sizing', () => {
    const root = createStudioCollectiblePreview({ ...base, kind: 'topper', artwork: { type: 'bundled' } })
    expect(root.querySelector<HTMLElement>('.topper-marker')?.style.backgroundSize).not.toBe('100% 100%')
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
