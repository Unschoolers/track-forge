// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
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
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function setup() {
  let published = false
  const revised = { ...draft, definition: { ...definition, cards: { Common: { id: card.id, revision: card.revision } } }, revision: 'd'.repeat(64), updatedAt: 3 }
  const request = vi.fn(async (body?: Record<string, unknown>, route?: string) => {
    if (body?.action === 'read') {
      const { revision, state, updatedAt, ...content } = body.id === avatar.id ? avatar : card
      return { record: { revision, state, updatedAt, content: { ...content, artwork: image } } }
    }
    if (body?.action === 'save') return { record: revised }
    if (body?.action === 'publish') {
      published = true
      return { record: { ...revised, state: 'published' } }
    }
    if (route === 'racers') return { items: published ? [{ ...revised, state: 'published' }, draft] : [draft] }
    if (route === 'content-studio?search=avatar') return { items: [], nextCursor: 'second' }
    if (route === 'content-studio?search=avatar&cursor=second') return { items: [avatar] }
    if (route === 'content-studio?search=racer-card') return { items: [card] }
    throw new Error('Unexpected studio request')
  })
  const editing = vi.fn()
  const root = createRacerLibrary({ client: createRacerClient(request), addAvatar: vi.fn(), editing })
  const tiles = () => [...root.querySelectorAll<HTMLButtonElement>('.racer-tile')]
  const filter = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.racer-filters button')].find(button => button.textContent === name)?.click()
  return { root, request, editing, tiles, filter }
}

it('keeps every starter, both portraits per Cup car and an uploaded avatar visible without writes', async () => {
  const { root, request, tiles, filter } = setup()
  await root.refresh()
  filter('No cards')
  expect(tiles()).toHaveLength(STARTER_AVATARS.length + CAR_IDS.length * 2 + 1)
  for (const { label } of STARTER_AVATARS) expect(root.textContent).toContain(label)
  for (const car of CAR_IDS) for (const tier of ['Common', 'Legendary']) {
    expect(root.textContent?.toLowerCase()).toContain(`${car} · ${tier.toLowerCase()}`)
  }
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
  const picker = root.querySelector('select')
  if (!publish || !picker) throw new Error('Missing card controls')
  expect(publish.disabled).toBe(true)
  picker.value = card.revision
  picker.dispatchEvent(new Event('change'))
  expect(root.dirty()).toBe(true)
  publish.click()
  await tick()
  expect(request).toHaveBeenCalledWith({ action: 'save', definition: { ...definition, cards: { Common: { id: card.id, revision: card.revision } } } }, 'racers')
  expect(request).toHaveBeenCalledWith({ action: 'publish', id: 'nova', revision: 'd'.repeat(64) }, 'racers')
  expect(root.dirty()).toBe(false)
  root.querySelector<HTMLButtonElement>('[data-action=racer-back]')?.click()
  await tick()
  filter('Cup ready')
  expect(tiles()).toHaveLength(1)
  tiles()[0]?.click()
  await tick()
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Common')
  expect(root.querySelector('.racer-editor__actions')?.hasAttribute('hidden')).toBe(true)
  root.dispose()
})
