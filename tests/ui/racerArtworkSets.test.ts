// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { CAR_IDS } from '@/domain/carId'
import type { SeasonCardFraming } from '@/domain/progression/seasonCardFraming'
import { createContentStudioPanel } from '@/ui/admin/contentStudio/studioPanel'
import * as winterCup from '@/ui/admin/contentStudio/winterCupCopy'

const common = 'yellow:winter-legends-2026-common'
const legendary = 'yellow:winter-legends-2026-legendary'
let framing: SeasonCardFraming
let panel: ReturnType<typeof createContentStudioPanel>

const request = vi.fn(async (body?: Record<string, unknown>, route?: string): Promise<unknown> => {
  if (route === 'season-card-framing?scenes=1') {
    if (body) {
      const id = String(body.outfitId)
      framing = {
        ...framing,
        revision: framing.revision + 1,
        cards: { ...framing.cards, [id]: body.framing as NonNullable<SeasonCardFraming['cards'][string]> },
        backgrounds: { ...framing.backgrounds, [id]: body.background as 'hearth' | 'circuit' },
      }
    }
    return structuredClone(framing)
  }
  if (!body && (route === 'racers' || route?.startsWith('content-studio?kind='))) return { items: [] }
  throw new Error(`Unexpected request to ${route}`)
})

function action(name: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  if (!button) throw new Error(`Missing action ${name}`)
  return button
}

function filter(name: string) {
  const button = [...panel.querySelectorAll<HTMLButtonElement>('.racer-filters button')].find(item => item.textContent === name)
  if (!button) throw new Error(`Missing filter ${name}`)
  button.click()
}

function yellowTile() {
  const tiles = [...panel.querySelectorAll<HTMLButtonElement>('.racer-tile')].filter(item => item.textContent?.includes('Yellow Racer'))
  expect(tiles).toHaveLength(1)
  const tile = tiles[0]
  if (!tile) throw new Error('Missing Yellow Racer')
  return tile
}

function expectBundledTiles() {
  const tiles = [...panel.querySelectorAll<HTMLButtonElement>('.racer-tile')]
  for (const car of CAR_IDS) {
    const label = `${car[0]?.toUpperCase()}${car.slice(1)} Racer`
    expect(tiles.filter(tile => tile.textContent?.includes(label)), label).toHaveLength(1)
  }
}

async function openYellow() {
  yellowTile().click()
  await vi.waitFor(() => expect(panel.querySelector('[aria-label="Racer name"]')).not.toBeNull())
}

function posts() {
  return request.mock.calls.filter(([body]) => body !== undefined)
}

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request') }))
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  document.body.innerHTML = '<div id="app"></div>'
  framing = { revision: 7, cards: { [common]: { x: 0, y: 0, scale: 1 } } }
  request.mockClear()
  panel = createContentStudioPanel(request)
  document.getElementById('app')?.append(panel)
  await panel.refresh()
})

afterEach(() => {
  panel.dispose()
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('shows each bundled racer once in All and Cup ready and preserves the Cup draft when switching sets', async () => {
  expectBundledTiles()
  filter('Cup ready')
  await vi.waitFor(expectBundledTiles)
  await openYellow()
  const name = panel.querySelector<HTMLInputElement>('[aria-label="Racer name"]')
  if (!name) throw new Error('Missing racer name')
  name.value = 'Edited Yellow Racer'
  name.dispatchEvent(new Event('input', { bubbles: true }))
  action('racer-set-winter').click()
  expect(panel.textContent).toContain('Yellow')
  const previews = [...panel.querySelectorAll<HTMLElement>('.racer-winter-cards .season-mini')]
  expect(previews.map(preview => [preview.dataset.rarity, preview.dataset.seasonOutfit])).toEqual([
    ['Common', common], ['Legendary', legendary],
  ])
  expect(panel.querySelectorAll('[data-action="racer-winter-common"]')).toHaveLength(1)
  expect(panel.querySelectorAll('[data-action="racer-winter-legendary"]')).toHaveLength(1)
  action('racer-set-cup').click()
  await vi.waitFor(() => expect(panel.querySelector<HTMLInputElement>('[aria-label="Racer name"]')?.value).toBe('Edited Yellow Racer'))
  vi.mocked(adminDialogs.confirm).mockResolvedValueOnce(false)
  action('racer-back').click()
  expect(panel.querySelector<HTMLInputElement>('[aria-label="Racer name"]')?.value).toBe('Edited Yellow Racer')
  action('racer-back').click()
  await vi.waitFor(yellowTile)
  expect(posts()).toEqual([])
})

it('publishes each Winter Legends placement to its own scene without publishing the Cup racer', async () => {
  await openYellow()
  action('racer-set-winter').click()
  for (const [control, outfitId] of [['racer-winter-common', common], ['racer-winter-legendary', legendary]] as const) {
    action(control).click()
    await vi.waitFor(() => expect(document.querySelector('.framing-status')?.textContent).toBe('Published placement'))
    expect(document.querySelector<HTMLElement>('dialog [data-season-outfit]')?.dataset.seasonOutfit).toBe(outfitId)
    const picker = document.querySelector<HTMLSelectElement>('[aria-label="Card background"]')
    if (!picker) throw new Error('Missing background picker')
    picker.value = 'circuit'
    picker.dispatchEvent(new Event('change', { bubbles: true }))
    action('frame-in').click()
    action('frame-publish').click()
    await vi.waitFor(() => expect(document.querySelector('.framing-status')?.textContent).toBe('Published for all players.'))
    action('frame-cancel').click()
    expect(document.querySelector('dialog')).toBeNull()
  }
  expect(posts()).toEqual([
    [{ outfitId: common, framing: { x: 0, y: 0, scale: 1.05 }, expectedRevision: 7, background: 'circuit' }, 'season-card-framing?scenes=1'],
    [{ outfitId: legendary, framing: { x: 0, y: 0, scale: 1.05 }, expectedRevision: 8, background: 'circuit' }, 'season-card-framing?scenes=1'],
  ])
  action('racer-winter-common').click()
  await vi.waitFor(() => expect(document.querySelector('.framing-status')?.textContent).toBe('Published placement'))
  panel.dispose()
  expect(document.querySelector('dialog')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['draft', 'published'] as const)('opens the returned Cup %s only on confirmation and never auto-publishes', async state => {
  const record = {
    definition: {
      id: winterCup.winterCupId('yellow'), label: 'Winter Legends · Yellow',
      avatar: { car: 'yellow', rarity: 'Common' }, cards: { Common: { car: 'yellow', rarity: 'Common' } },
    },
    state, revision: 'a'.repeat(64), updatedAt: 2,
  } as const
  const save = vi.spyOn(winterCup, 'createWinterCupDraft').mockResolvedValue(record)
  await openYellow()
  action('racer-set-winter').click()
  vi.mocked(adminDialogs.confirm).mockResolvedValueOnce(false)
  action('racer-winter-copy').click()
  expect(save).not.toHaveBeenCalled()
  action('racer-winter-copy').click()
  await vi.waitFor(() => expect(action('racer-publish').disabled).toBe(state === 'published'))
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'yellow', framing)
  expect(panel.querySelector<HTMLInputElement>('[aria-label="Racer name"]')?.value).toBe(record.definition.label)
  expect(posts()).toEqual([])
  action('racer-back').click()
  await vi.waitFor(() => expect(panel.querySelector('.racer-winter-cards')).not.toBeNull())
})
