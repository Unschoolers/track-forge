// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFramingClient } from '@/ui/admin/seasonStudio/cardFraming'
import { createSeasonEditor } from '@/ui/admin/seasonStudio/editor'
import type { SeasonCardFraming } from '@/domain/progression/seasonCardFraming'

const legendary = 'blue:winter-legends-2026-legendary'
const common = 'blue:winter-legends-2026-common'
const original = { x: .1, y: -.1, scale: 1.2 }
const other = { x: -.2, y: .1, scale: .8 }
let state: SeasonCardFraming
let readFails: boolean
let postMode: 'ok' | 'conflict' | 'mismatch' | 'wrong-source'
let studio: ReturnType<typeof createSeasonEditor>

const send = vi.fn(async (body?: Record<string, unknown>): Promise<unknown> => {
  if (!body) {
    if (readFails) throw new Error('Read unavailable')
    return structuredClone(state)
  }
  if (postMode === 'conflict') throw new Error('Placement revision conflict')
  if (postMode === 'mismatch') return structuredClone(state)
  if (postMode === 'wrong-source') return { revision: state.revision + 1, cards: { [common]: body.framing } }
  if (!body.outfitId) {
    state = { ...state, revision: state.revision + 1, background: body.background as 'hearth' | 'circuit' }
    return structuredClone(state)
  }
  const id = String(body.outfitId)
  const backgrounds = { ...state.backgrounds }
  if (body.background === null) delete backgrounds[id]
  else if (body.background !== undefined) backgrounds[id] = body.background as 'hearth' | 'circuit'
  state = { ...state, revision: state.revision + 1, cards: { ...state.cards, [id]: body.framing as typeof original },
    ...(body.background === undefined ? {} : { backgrounds }) }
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
  action('season-edit-4-founder').click()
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
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  vi.spyOn(Storage.prototype, 'setItem')
  vi.stubGlobal('fetch', vi.fn())
  studio = createSeasonEditor(createFramingClient(send))
  document.getElementById('app')?.append(studio.element)
  studio.refresh()
})

afterEach(() => {
  studio.suspend()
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

    vi.mocked(adminDialogs.confirm).mockResolvedValueOnce(false)
    action('frame-publish').click()
    expect(posts()).toEqual([])
    action('frame-publish').click()
    await vi.waitFor(() => expect(status()).toBe('Published for all players.'))
    expect(posts()).toEqual([{ outfitId: legendary, framing: { x: 0, y: 0, scale: 1.05 }, expectedRevision: 7 }])
    expect(state).toEqual({ revision: 8, cards: { [legendary]: { x: 0, y: 0, scale: 1.05 }, [common]: other } })

    action('frame-cancel').click()
    expect(document.querySelector('dialog')).toBeNull()
    action('season-edit-1-free').click()
    await vi.waitFor(() => expect(status()).toBe('Published placement'))
    expect(scene().dataset.seasonOutfit).toBe(common)
    expect(scene().style.getPropertyValue('--driver-x')).toBe('-20%')
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('0.8')
    expect(action('frame-publish').disabled).toBe(true)
  })

  it('confirms dirty discard from both Back and Escape', async () => {
    await openEditor()
    action('frame-in').click()
    vi.mocked(adminDialogs.confirm).mockResolvedValueOnce(false)
    action('close-dialog').click()
    expect(status()).toBe('Unpublished changes')
    vi.mocked(adminDialogs.confirm).mockResolvedValueOnce(false)
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(status()).toBe('Unpublished changes')
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
    await vi.waitFor(() => expect(document.querySelector('.season-framing')).toBeNull())
    expect(document.querySelector('dialog')).toBeNull()
    expect(action('season-edit-4-founder').isConnected).toBe(true)
    expect(posts()).toEqual([])
  })

  it('recovers from failed reads and preserves the draft on conflict and mismatched responses', async () => {
    readFails = true
    action('season-edit-4-founder').click()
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
    await vi.waitFor(() => expect(posts()).toHaveLength(3))
    await vi.waitFor(() => expect(status()).toContain('Could not confirm publication'))
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.25')
    expect(posts()).toHaveLength(3)
    vi.mocked(adminDialogs.confirm).mockResolvedValueOnce(false)
    action('frame-reload').click()
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.25')
    action('frame-reload').click()
    await vi.waitFor(() => expect(status()).toBe('Published placement'))
    expect(scene().style.getPropertyValue('--driver-scale')).toBe('1.2')
    expect(action('frame-publish').disabled).toBe(true)
  })
})

function chooseBackground(value: string) {
  const picker = document.querySelector<HTMLSelectElement>('select[aria-label="Card background"]')
  if (!picker) throw new Error('Missing background picker')
  picker.value = value
  picker.dispatchEvent(new Event('change', { bubbles: true }))
}

it('publishes the season default and a card override independently, then clears the override', async () => {
  action('season-background').click()
  await vi.waitFor(() => expect(status()).toBe('Published placement'))
  chooseBackground('circuit')
  expect(posts()).toEqual([])
  action('frame-publish').click()
  await vi.waitFor(() => expect(status()).toBe('Published for all players.'))
  expect(posts()).toEqual([{ background: 'circuit', expectedRevision: 7 }])
  action('frame-cancel').click()
  action('season-edit-4-founder').click()
  await vi.waitFor(() => expect(status()).toBe('Published placement'))
  chooseBackground('hearth')
  action('frame-publish').click()
  await vi.waitFor(() => expect(status()).toBe('Published for all players.'))
  expect(posts()[1]).toEqual({ outfitId: legendary, framing: original, expectedRevision: 8, background: 'hearth' })
  chooseBackground('')
  action('frame-publish').click()
  await vi.waitFor(() => expect(status()).toBe('Published for all players.'))
  expect(posts()[2]).toEqual({ outfitId: legendary, framing: original, expectedRevision: 9, background: null })
  expect(state.background).toBe('circuit')
  expect(state.backgrounds?.[legendary]).toBeUndefined()
  expect(state.cards[common]).toEqual(other)
})

it('keeps uploaded scenes pinned across placement edits and rejects a mismatched publication', async () => {
  const upload = { id: 'card-background:lodge', revision: 'a'.repeat(64) }
  const older = { ...upload, revision: 'b'.repeat(64) }
  state = { ...state, background: older, backgrounds: { [legendary]: upload } }
  await openEditor()
  expect(scene().style.getPropertyValue('--card-background')).toContain(upload.revision)
  action('frame-in').click()
  action('frame-publish').click()
  await vi.waitFor(() => expect(status()).toBe('Published for all players.'))
  expect(posts()[0]).not.toHaveProperty('background')
  expect(state.backgrounds?.[legendary]).toEqual(upload)
  const wrong = createFramingClient(async () => ({ ...state, revision: state.revision + 1 }))
  await expect(wrong.publishBackground(upload, state.revision)).rejects.toThrow('Could not confirm')
  await expect(wrong.publish(legendary, original, state.revision, older)).rejects.toThrow('Could not confirm')
})
