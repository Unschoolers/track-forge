// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFramingClient } from '@/ui/admin/seasonStudio/cardFraming'
import { createSeasonStudio } from '@/ui/admin/seasonStudio/panel'
import type { SeasonCardFraming } from '@/domain/progression/seasonCardFraming'

const legendary = 'blue:winter-legends-2026-legendary'
const common = 'blue:winter-legends-2026-common'
const original = { x: .1, y: -.1, scale: 1.2 }
const other = { x: -.2, y: .1, scale: .8 }
let state: SeasonCardFraming
let readFails: boolean
let postMode: 'ok' | 'conflict' | 'mismatch' | 'wrong-source'
let studio: ReturnType<typeof createSeasonStudio>

const send = vi.fn(async (body?: Record<string, unknown>): Promise<unknown> => {
  if (!body) {
    if (readFails) throw new Error('Read unavailable')
    return structuredClone(state)
  }
  if (postMode === 'conflict') throw new Error('Placement revision conflict')
  if (postMode === 'mismatch') return structuredClone(state)
  if (postMode === 'wrong-source') return { revision: state.revision + 1, cards: { [common]: body.framing } }
  const id = String(body.outfitId)
  state = { revision: state.revision + 1, cards: { ...state.cards, [id]: body.framing as typeof original } }
  return structuredClone(state)
})

function action(id: string): HTMLButtonElement {
  const node = document.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)
  if (!node) throw new Error(`Missing action ${id}`)
  return node
}

function status(): string {
  return document.querySelector('.framing-status')?.textContent ?? ''
}

function scene(): HTMLElement {
  const node = document.querySelector<HTMLElement>('.season-framing [data-season-outfit]')
  if (!node) throw new Error('Missing editor artwork')
  return node
}

function posts() {
  return send.mock.calls.flatMap(([body]) => body ? [body] : [])
}

async function openEditor() {
  action('season-reward-4-founder').click()
  action('season-place').click()
  await vi.waitFor(() => expect(status()).toBe('Published placement'))
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  document.body.innerHTML = '<div id="app"></div>'
  state = { revision: 7, cards: { [legendary]: original, [common]: other } }
  readFails = false
  postMode = 'ok'
  send.mockClear()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.spyOn(Storage.prototype, 'setItem')
  vi.stubGlobal('fetch', vi.fn())
  studio = createSeasonStudio(createFramingClient(send))
  document.getElementById('app')?.append(studio.element)
  document.querySelector<HTMLInputElement>('input[value="Rewards"]')?.click()
})

afterEach(() => {
  studio.dispose()
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Season Studio card placement', () => {
  it('reads the selected source, previews locally and publishes only after confirmation', async () => {
    await openEditor()
    expect(scene().dataset.seasonOutfit).toBe(legendary)
    expect(scene().style.getPropertyValue('--driver-x')).toBe('10%')
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.2')
    expect(action('frame-publish').disabled).toBe(true)

    action('frame-in').click()
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.25')
    action('frame-reset').click()
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1')
    action('frame-in').click()
    expect(posts()).toEqual([])
    expect(Storage.prototype.setItem).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()

    vi.mocked(window.confirm).mockReturnValueOnce(false)
    action('frame-publish').click()
    expect(posts()).toEqual([])
    action('frame-publish').click()
    await vi.waitFor(() => expect(status()).toBe('Published for all players.'))
    expect(posts()).toEqual([{ outfitId: legendary, framing: { x: 0, y: 0, scale: 1.05 }, expectedRevision: 7 }])
    expect(state).toEqual({ revision: 8, cards: { [legendary]: { x: 0, y: 0, scale: 1.05 }, [common]: other } })

    action('frame-cancel').click()
    action('close-dialog').click()
    action('season-reward-1-free').click()
    action('season-place').click()
    await vi.waitFor(() => expect(status()).toBe('Published placement'))
    expect(scene().dataset.seasonOutfit).toBe(common)
    expect(scene().style.getPropertyValue('--driver-x')).toBe('-20%')
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('0.8')
    expect(action('frame-publish').disabled).toBe(true)
  })

  it('confirms dirty discard from both Back and Escape', async () => {
    await openEditor()
    action('frame-in').click()
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    action('close-dialog').click()
    expect(status()).toBe('Unpublished changes')
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(status()).toBe('Unpublished changes')
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(document.querySelector('.season-framing')).toBeNull()
    expect(action('season-place')).toBeTruthy()
    expect(posts()).toEqual([])
  })

  it('recovers from failed reads and preserves the draft on conflict and mismatched responses', async () => {
    action('season-reward-4-founder').click()
    readFails = true
    action('season-place').click()
    await vi.waitFor(() => expect(status()).toBe('Read unavailable'))
    expect(action('frame-publish').disabled).toBe(true)
    readFails = false
    action('frame-reload').click()
    await vi.waitFor(() => expect(status()).toBe('Published placement'))
    action('frame-in').click()
    postMode = 'conflict'
    action('frame-publish').click()
    await vi.waitFor(() => expect(status()).toBe('Placement revision conflict'))
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.25')
    postMode = 'mismatch'
    action('frame-publish').click()
    await vi.waitFor(() => expect(status()).toContain('Could not confirm publication'))
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.25')
    postMode = 'wrong-source'
    action('frame-publish').click()
    await vi.waitFor(() => expect(status()).toContain('Could not confirm publication'))
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.25')
    expect(posts()).toHaveLength(3)
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    action('frame-reload').click()
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.25')
    action('frame-reload').click()
    await vi.waitFor(() => expect(status()).toBe('Published placement'))
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.2')
    expect(action('frame-publish').disabled).toBe(true)
  })
})
