// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { STARTER_AVATARS } from '@/domain/progression/starterAvatars'
import { CAR_IDS } from '@/domain/carId'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createRacerLibrary } from '@/ui/admin/contentStudio/racerLibrary'
import type { RacerDefinition, RacerRecord } from '@/domain/contentStudio/racers'

const image = { type: 'upload', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', width: 2, height: 1 }
const metadata = { car: 'blue', rarity: 'Common', state: 'draft', updatedAt: 1 }
const avatar = { ...metadata, id: 'avatar:nova', label: 'Nova', kind: 'avatar', revision: 'a'.repeat(64) }
const card = { ...metadata, id: 'racer-card:nova', label: 'Original card', kind: 'racer-card', revision: 'b'.repeat(64) }
const definition: RacerDefinition = { id: 'nova', label: 'Nova', avatar: { id: avatar.id, revision: avatar.revision }, cards: {} }
const draft = { definition, revision: 'c'.repeat(64), updatedAt: 2, state: 'draft' }
beforeEach(() => { vi.stubGlobal('crypto', webcrypto) })
afterEach(() => { vi.unstubAllGlobals() })

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function setup(extraCards: readonly (typeof card)[] = [], extraAvatars: readonly (typeof avatar)[] = [], records: readonly RacerRecord[] = []) {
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
    if (route === 'racers') return { items: [...(published ? [{ ...revised, state: 'published' }, draft] : [draft]), ...records] }
    if (route === 'content-studio?kind=avatar') return { items: [], nextCursor: 'second' }
    if (route === 'content-studio?kind=avatar&cursor=second') return { items: [avatar, ...extraAvatars] }
    if (route === 'content-studio?kind=racer-card') return { items: [card, ...extraCards] }
    throw new Error('Unexpected studio request')
  })
  const editing = vi.fn()
  const root = createRacerLibrary({ client: createRacerClient(request), addAvatar: vi.fn(), editing })
  const tiles = () => [...root.querySelectorAll<HTMLButtonElement>('.racer-tile')]
  const filter = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.racer-filters button')].find(button => button.textContent === name)?.click()
  const search = (value: string) => {
    const input = root.querySelector<HTMLInputElement>('[aria-label="Search racers"]')
    if (!input) throw new Error('Missing racer search')
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return { root, request, editing, tiles, filter, search }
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
  expect(tiles()).toHaveLength(CAR_IDS.length)
  for (const car of CAR_IDS) expect(tiles().filter(tile => tile.textContent?.toLowerCase().includes(`${car} racer`))).toHaveLength(1)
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
  await vi.waitFor(() => expect(tiles()).toHaveLength(CAR_IDS.length + 1))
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

it('keeps copied Winter artwork inside its bundled tile and finds it by either set name', async () => {
  const winterAvatar = { ...avatar, id: 'avatar:cup-winter-legends-2026-yellow-common', label: 'Winter Legends · Yellow' }
  const winterCopy: RacerRecord = {
    definition: {
      id: 'cup-winter-legends-2026-yellow', label: 'Winter Legends · Yellow',
      avatar: { id: winterAvatar.id, revision: winterAvatar.revision },
      cards: { Common: { id: card.id, revision: card.revision } },
    },
    revision: 'e'.repeat(64), state: 'published', updatedAt: 4,
  }
  const { root, request, tiles, filter, search } = setup([], [winterAvatar], [winterCopy])
  await root.refresh()
  const yellow = tiles().filter(tile => tile.textContent?.includes('Yellow Racer'))
  expect(yellow).toHaveLength(1)
  expect(yellow[0]?.querySelectorAll('.racer-portrait-stack img')).toHaveLength(2)
  expect(yellow[0]?.textContent).toContain('Winter Legends')
  expect(tiles().some(tile => tile.textContent?.includes('Winter Legends · Yellow'))).toBe(false)
  for (const query of ['Yellow', 'Christmas']) {
    search(query)
    expect(tiles()).toHaveLength(query === 'Yellow' ? 1 : CAR_IDS.length)
    expect(tiles().filter(tile => tile.textContent?.includes('Yellow Racer'))).toHaveLength(1)
  }
  filter('Cup ready')
  expect(tiles()).toHaveLength(CAR_IDS.length)
  search('Yellow')
  expect(tiles()).toHaveLength(1)
  expect(tiles()[0]?.textContent).toContain('Yellow Racer')
  expect(request.mock.calls.every(([body]) => !body)).toBe(true)
  root.dispose()
})

it('opens the newer draft in All and the latest publication in Cup ready', async () => {
  const published: RacerRecord = {
    definition: { ...definition, id: 'comet', label: 'Published Comet', cards: { Common: { id: card.id, revision: card.revision } } },
    revision: 'e'.repeat(64), state: 'published', updatedAt: 4,
  }
  const newer: RacerRecord = {
    definition: { ...published.definition, label: 'Draft Comet' },
    revision: 'f'.repeat(64), state: 'draft', updatedAt: 5,
  }
  const { root, tiles, filter } = setup([], [], [newer, published])
  await root.refresh()
  expect(tiles().filter(tile => tile.textContent?.includes('Comet'))).toHaveLength(1)
  expect(tiles().find(tile => tile.textContent?.includes('Comet'))?.textContent).toContain('Draft Comet')
  filter('Cup ready')
  expect(tiles()).toHaveLength(CAR_IDS.length + 1)
  const ready = tiles().find(tile => tile.textContent?.includes('Published Comet'))
  if (!ready) throw new Error('Missing published racer')
  ready.click()
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[aria-label="Racer name"]')?.value).toBe('Published Comet'))
  expect(root.querySelector('[data-action=racer-publish]')).toHaveProperty('disabled', true)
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

it('keeps a retired avatar and its alternate pose inside the same racer after a portrait change', async () => {
  const previous = { ...avatar, id: 'avatar:first', label: 'Retired avatar', revision: '6'.repeat(64) }
  const variant = { ...avatar, id: 'avatar:second', label: 'Retired pose', revision: '7'.repeat(64) }
  const record: RacerRecord = {
    definition: {
      ...definition,
      avatar: { id: previous.id, revision: previous.revision },
      cards: { Common: { id: card.id, revision: card.revision } },
      avatarVariants: { Rare: { id: variant.id, revision: variant.revision } },
    },
    state: 'published', updatedAt: 1, revision: '1'.repeat(64),
  }
  const { root, tiles } = setup([], [previous, variant], [record])
  await root.refresh()
  expect(tiles().filter(tile => tile.textContent?.includes('Retired'))).toHaveLength(0)
  expect(tiles().filter(tile => tile.textContent?.includes('Nova'))).toHaveLength(1)
  root.dispose()
})
