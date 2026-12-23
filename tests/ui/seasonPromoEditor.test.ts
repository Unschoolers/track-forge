// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { createSeasonLibrary } from '@/ui/admin/seasonStudio/library'
import { createPromoEditor } from '@/ui/admin/seasonStudio/promoEditor'
import { createWelcomeBackground } from '@/ui/admin/seasonStudio/welcomeBackground'
import { winterPromotion } from '@/ui/modals/promotion'
import { requireFixture } from '../fixtures/requireFixture'

const item: StudioSummary = { kind: 'card-background', id: 'mountain', label: 'Mountain', rarity: 'Common',
  car: 'red', revision: 'b'.repeat(64), state: 'published', publishedAt: 1, updatedAt: 1 }
const ref = { id: item.id, revision: item.revision }
const key = `${ref.id}@${ref.revision}`
const id = winterSeason.id

async function setup(saved = false, pinned = false) {
  const request = vi.fn().mockResolvedValueOnce({ items: [], windows: [], posters: saved ? [{ id, poster: ref }] : [],
    ...(pinned ? { backgroundRewards: [{ id: `asset:${ref.id}@${ref.revision}`, seasonId: id, title: winterSeason.title, artwork: ref }] } : {}) })
  const library = createSeasonLibrary(request)
  await library.load()
  const list = vi.fn(async (): Promise<StudioSummary[]> => [item, { ...item, id: 'draft', state: 'draft' }])
  const panel = createPromoEditor(library, () => {}, list)
  expect(list).not.toHaveBeenCalled()
  panel.setAttribute('open', '')
  panel.dispatchEvent(new Event('toggle'))
  await Promise.resolve()
  const input = requireFixture(panel.querySelector('select'))
  const save = requireFixture(panel.querySelector<HTMLButtonElement>('[data-action=season-save-poster]'))
  const image = () => requireFixture(panel.querySelector('img'))
  function choose(value: string) {
    input.value = value
    input.dispatchEvent(new Event('change'))
  }
  return { request, library, panel, input, save, image, choose }
}

it('previews only published uploads and saves the exact revision separately from the season', async () => {
  const { input, image, choose, save, request, library } = await setup()
  const welcome = createWelcomeBackground(library)
  expect(welcome.querySelector('img')?.getAttribute('src')).toBe(cardBackgroundUrl('hearth'))
  expect([...input.options].map(option => option.value)).toEqual(['', key])
  expect(save.disabled).toBe(true)
  choose(key)
  expect(image().src).toBe(cardBackgroundUrl(ref))
  expect(request).toHaveBeenCalledTimes(1)
  request.mockResolvedValueOnce({ id, poster: ref })
  save.click()
  expect(request).toHaveBeenLastCalledWith({ action: 'poster', id, poster: ref, expectedPoster: null }, 'seasons')
  await vi.waitFor(() => expect(library.poster).toEqual(ref))
  expect(save.disabled).toBe(true)
  expect(library.dirty).toBe(false)
  expect(createWelcomeBackground(library).querySelector('img')?.getAttribute('src')).toBe(cardBackgroundUrl('hearth'))
})

it('allows reverting to bundled art and keeps the previous poster on a conflict', async () => {
  const { input, image, choose, save, request, library, panel } = await setup(true)
  expect(input.value).toBe(key)
  choose('')
  expect(image().getAttribute('src')).toBe(winterPromotion.artwork)
  request.mockRejectedValueOnce(new Error('Reload the season.'))
  save.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Reload the season.'))
  expect(library.poster).toEqual(ref)
  request.mockResolvedValueOnce({ id, poster: null })
  save.click()
  expect(request).toHaveBeenLastCalledWith({ action: 'poster', id, poster: null, expectedPoster: ref }, 'seasons')
  await vi.waitFor(() => expect(library.poster).toBeNull())
})

it('blocks a broken preview without letting a late image error disable the current selection', async () => {
  const { choose, image, save } = await setup()
  choose(key)
  const broken = image()
  broken.dispatchEvent(new Event('error'))
  expect(save.disabled).toBe(true)
  choose('')
  choose(key)
  broken.dispatchEvent(new Event('error'))
  expect(save.disabled).toBe(false)
})

it('shows the corrected room for a legacy pinned promo without tying it to the startup image', async () => {
  const { choose, panel, save, request, library } = await setup(true, true)
  const welcome = createWelcomeBackground(library)
  expect(panel.querySelector('.season-welcome-background')).toBeNull()
  expect(welcome.textContent).toContain('Fixed')
  expect(welcome.querySelector('img')?.getAttribute('src')).toBe(cardBackgroundUrl('hearth'))
  choose('')
  request.mockResolvedValueOnce({ id, poster: null })
  save.click()
  await vi.waitFor(() => expect(library.poster).toBeNull())
  expect(createWelcomeBackground(library).querySelector('img')?.getAttribute('src')).toBe(cardBackgroundUrl('hearth'))
})
