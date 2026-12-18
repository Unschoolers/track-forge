// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { STARTER_AVATARS } from '@/domain/progression/starterAvatars'
import { CAR_IDS } from '@/domain/carId'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createRacerLibrary } from '@/ui/admin/contentStudio/racerLibrary'
import type { RacerDefinition } from '@/domain/contentStudio/racers'

const image = { type: 'upload', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', width: 2, height: 1 }
const metadata = { car: 'blue', rarity: 'Common', state: 'draft', updatedAt: 1 }
const avatar = { ...metadata, id: 'avatar:nova', label: 'Nova', kind: 'avatar', revision: 'a'.repeat(64) }
const card = { ...metadata, id: 'racer-card:nova', label: 'Original card', kind: 'racer-card', revision: 'b'.repeat(64) }
const definition: RacerDefinition = { id: 'nova', label: 'Nova', avatar: { id: avatar.id, revision: avatar.revision }, cards: {} }
const draft = { definition, revision: 'c'.repeat(64), updatedAt: 2, state: 'draft' }
beforeEach(() => { vi.stubGlobal('crypto', webcrypto) })
afterEach(() => { vi.unstubAllGlobals() })

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function setup(extraCards: readonly (typeof card)[] = [], extraAvatars: readonly (typeof avatar)[] = []) {
  let published = false
  const revised = { ...draft, definition: { ...definition, cards: { Common: { id: card.id, revision: card.revision } } }, revision: 'd'.repeat(64), updatedAt: 3 }
  const request = vi.fn(async (body?: Record<string, unknown>, route?: string) => {
    if (body?.action === 'read') {
      const { revision, state, updatedAt, ...content } = body.id === avatar.id ? avatar : extraCards.find(item => item.id === body.id) ?? card
      return { record: { revision, state, updatedAt, content: { ...content, artwork: image } } }
    }
    if (body?.action === 'save') return { record: revised }
    if (body?.action === 'publish') {
      published = true
      return { record: { ...revised, state: 'published' } }
    }
    if (route === 'racers') return { items: published ? [{ ...revised, state: 'published' }, draft] : [draft] }
    if (route === 'content-studio?kind=avatar') return { items: [], nextCursor: 'second' }
    if (route === 'content-studio?kind=avatar&cursor=second') return { items: [avatar, ...extraAvatars] }
    if (route === 'content-studio?kind=racer-card') return { items: [card, ...extraCards] }
    throw new Error('Unexpected studio request')
  })
  const editing = vi.fn()
  const root = createRacerLibrary({ client: createRacerClient(request), addAvatar: vi.fn(), editing })
  const tiles = () => [...root.querySelectorAll<HTMLButtonElement>('.racer-tile')]
  const filter = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.racer-filters button')].find(button => button.textContent === name)?.click()
  return { root, request, editing, tiles, filter }
}

it('keeps every starter and one bundled racer per Cup car visible without writes', async () => {
  const { root, request, tiles, filter } = setup()
  await root.refresh()
  expect(tiles()).toHaveLength(STARTER_AVATARS.length + CAR_IDS.length + 1)
  for (const { label } of STARTER_AVATARS) expect(root.textContent).toContain(label)
  for (const car of CAR_IDS) { const tile = tiles().find(item => item.textContent?.toLowerCase().includes(`${car} racer`)); expect(tile?.textContent).toContain('Published') }
  expect(tiles().find(item => item.textContent?.includes('Precision Driver'))?.textContent).toContain('Unpublished')
  filter('No cards')
  expect(tiles()).toHaveLength(STARTER_AVATARS.length + 1)
  filter('Cup ready')
  expect(tiles()).toHaveLength(0)
  expect(request.mock.calls.every(([body]) => !body)).toBe(true)
  root.dispose()
})

it('links an existing Common card to a thumbnail-less avatar, publishes one revision and reopens it', async () => {
  const { root, request, editing, tiles, filter } = setup()
  await root.refresh()
  tiles()[0]?.click()
  await tick()
  expect(editing).toHaveBeenCalledWith(true)
  expect(root.querySelector<HTMLImageElement>('.racer-editor__portrait')?.src).toBe(image.dataUrl)
  const publish = root.querySelector<HTMLButtonElement>('[data-action=racer-publish]')
  const picker = root.querySelector<HTMLSelectElement>('[aria-label="Choose existing racer card"]')
  if (!publish || !picker) throw new Error('Missing card controls')
  expect(publish.disabled).toBe(true)
  picker.value = `${card.id}@${card.revision}`
  picker.dispatchEvent(new Event('change'))
  expect(root.dirty()).toBe(true)
  expect(publish.disabled).toBe(true)
  root.querySelector<HTMLButtonElement>('[data-action=racer-save]')?.click()
  await tick()
  publish.click()
  root.querySelector<HTMLButtonElement>('[data-action=racer-confirm-publish]')?.click()
  await tick()
  expect(request).toHaveBeenCalledWith({ action: 'save', definition: { ...definition, cards: { Common: { id: card.id, revision: card.revision } } } }, 'racers')
  expect(request).toHaveBeenCalledWith({ action: 'publish', id: 'nova', revision: 'd'.repeat(64) }, 'racers')
  expect(root.dirty()).toBe(false)
  root.querySelector<HTMLButtonElement>('[data-action=racer-back]')?.click()
  await tick()
  filter('Cup ready')
  await vi.waitFor(() => expect(tiles()).toHaveLength(1))
  tiles()[0]?.click()
  await tick()
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Common')
  expect(root.querySelector<HTMLButtonElement>('[data-action=racer-publish]')?.textContent).toBe('Published')
  expect(root.querySelector<HTMLButtonElement>('[data-action=racer-save]')?.disabled).toBe(true)
  root.dispose()
})

it('opens one bundled racer with its actual Common and Legendary cards and portraits', async () => {
  const { root, request, tiles } = setup()
  await root.refresh()
  tiles().find(tile => tile.textContent?.includes('Blue Racer'))?.click()
  await vi.waitFor(() => expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Common'))
  const common = root.querySelector<HTMLImageElement>('.racer-editor__portrait')?.src
  expect(common).toBeTruthy()
  expect(root.querySelector('[data-action=racer-publish]')).toHaveProperty('disabled', true)
  expect(root.textContent).toContain('Save a draft to use this racer in a custom Cup')
  root.querySelector<HTMLButtonElement>('[data-rarity=Legendary]')?.click()
  await vi.waitFor(() => expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary'))
  await vi.waitFor(() => expect(root.querySelector<HTMLImageElement>('.racer-editor__portrait')?.src).not.toBe(common))
  expect(root.dirty()).toBe(false)
  expect(request.mock.calls.every(([body]) => !body)).toBe(true)
  root.dispose()
})

it('suggests unambiguous previously imported Precision Driver artwork in one tile without writing', async () => {
  const common = { ...card, id: 'racer-card:precision-common', label: 'Precision Driver', revision: 'e'.repeat(64) }
  const legendary = { ...common, id: 'racer-card:precision-legendary', rarity: 'Legendary', revision: 'f'.repeat(64) }
  const { root, request, tiles } = setup([legendary, common])
  await root.refresh()
  const precision = tiles().filter(tile => tile.textContent?.includes('Precision Driver'))
  expect(precision).toHaveLength(1)
  expect(precision[0]?.textContent).toContain('Draft')
  precision[0]?.click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ action: 'read', id: common.id, revision: common.revision }, 'content-studio'))
  expect(root.querySelector('[data-rarity=Legendary]')?.textContent).toContain('Saved art')
  expect(request.mock.calls.every(([body]) => body?.action !== 'save' && body?.action !== 'publish')).toBe(true)
  root.dispose()
})

it('does not suggest card artwork when two racer identities have the same name', async () => {
  const common = { ...card, id: 'racer-card:precision-common', label: 'Precision Driver' }
  const other = { ...avatar, id: 'avatar:other-precision', label: 'Precision Driver', revision: 'e'.repeat(64) }
  const { root, tiles } = setup([common], [other])
  await root.refresh()
  const precision = tiles().filter(tile => tile.textContent?.includes('Precision Driver'))
  expect(precision).toHaveLength(2)
  for (const tile of precision) expect(tile.textContent).toContain('Unpublished')
  root.dispose()
})
