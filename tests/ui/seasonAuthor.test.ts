// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { seasonSlots, winterSeason, type SeasonCommand, type SeasonRecord } from '@/domain/progression/seasonDefinition'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createSeasonWorkspace } from '@/ui/admin/seasonStudio/workspace'
import { createSeasonLibrary } from '@/ui/admin/seasonStudio/library'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { assignReward, createSeasonLineup } from '@/ui/admin/seasonStudio/lineup'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import { requireFixture } from '../fixtures/requireFixture'

const week = 7 * 86_400_000
const windows = Array.from({ length: 12 }, (_, i) => ({
  week: requireFixture(winterSeason.weeks.at(-1)) + 7 * (i + 1),
  startsAt: winterSeason.endsAt + i * week, endsAt: winterSeason.endsAt + (i + 1) * week,
}))
const action = (name: string) => requireFixture(document.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))

function server() {
  const items: SeasonRecord[] = []
  const writes: SeasonCommand[] = []
  const request = vi.fn(async (body: Record<string, unknown> | undefined, route: string): Promise<unknown> => {
    expect(route).toBe('seasons')
    if (!body) return { items, windows }
    const command = body as SeasonCommand
    writes.push(command)
    const { definition } = command
    const state = { save: 'draft', publish: 'published', cancel: 'cancelled' } as const
    const item = { definition: { ...definition, revision: definition.revision + 1 }, state: state[command.action] }
    items.splice(0, items.length, item)
    return { item }
  })
  return { request, writes, items }
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  vi.spyOn(Date, 'now').mockReturnValue(winterSeason.startsAt)
  document.body.innerHTML = '<div id="app"></div>'
})

afterEach(() => {
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.restoreAllMocks()
})

it('preserves the typed name while filling slots, rehearses the draft locally and publishes only a confirmed revision', async () => {
  const { request, writes } = server()
  const client = createRacerClient(async () => ({ items: [] }))
  vi.spyOn(client.framing, 'read').mockResolvedValue({ revision: 0, cards: {} })
  const studio = createSeasonWorkspace(client, async () => ({ currentWeek: 20815, slots: [] }), vi.fn(), vi.fn(), request)
  requireFixture(document.getElementById('app')).append(studio.element)
  await studio.refresh()
  action('admin-season-view-1').click()
  const welcome = requireFixture(document.querySelector<HTMLElement>('.season-welcome-background'))
  expect(welcome.querySelector('img')?.getAttribute('src')).toBe(cardBackgroundUrl('hearth'))
  expect(welcome.closest('.season-promo')).toBeNull()
  action('season-new').click()
  expect(action('season-publish').disabled).toBe(true)
  const title = requireFixture(document.querySelector<HTMLInputElement>('[aria-label="Season title"]'))
  title.value = 'Harbor Lights'
  title.dispatchEvent(new Event('input'))
  action('season-fill').click()
  action('season-welcome').click()
  action('season-choice-0').click()
  expect(document.querySelector<HTMLInputElement>('[aria-label="Season title"]')?.value).toBe('Harbor Lights')
  expect(action('season-publish').disabled).toBe(true)
  action('season-save').click()
  await vi.waitFor(() => expect(action('season-publish').disabled).toBe(false))
  expect(writes[0]?.definition).toMatchObject({ title: 'Harbor Lights', revision: 0, startsAt: winterSeason.endsAt })
  action('admin-season-view-2').click()
  expect(document.querySelector('.season-notice')?.textContent).toContain('Harbor Lights')
  action('season-complete').click()
  expect(action('open-forge-pass').textContent).toContain('1/20')
  expect(writes).toHaveLength(1)
  action('admin-season-view-1').click()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  action('season-publish').click()
  expect(writes).toHaveLength(1)
  confirm.mockReturnValue(true)
  action('season-publish').click()
  await vi.waitFor(() => expect(document.querySelector('[data-action=season-cancel]')?.textContent).toContain('Cancel scheduled'))
  expect(writes[1]).toMatchObject({ action: 'publish', definition: { revision: 1, title: 'Harbor Lights' } })
  expect(document.querySelector('[data-action=season-save]')).toBeNull()
  action('season-cancel').click()
  await vi.waitFor(() => expect(document.querySelector('[data-action=season-cancel]')).toBeNull())
  expect(writes.map(command => command.action)).toEqual(['save', 'publish', 'cancel'])
  studio.dispose()
})

it('copies spin placement only, preserves the published source and detects collectible collisions', async () => {
  const library = createSeasonLibrary(server().request)
  await library.load()
  library.create(true)
  const draft = library.current.definition
  expect(draft.id).not.toBe(winterSeason.id)
  expect(draft.weeks[0]).toBe(requireFixture(windows[0]).week)
  expect(draft.free[0]).toBeNull()
  expect(draft.free[1]?.kind).toBe('spin')
  const slots = seasonSlots(draft)
  const reward = requireFixture(winterSeason.free[0])
  const first = assignReward(draft, requireFixture(slots[1]), reward)
  library.update(assignReward(first, requireFixture(slots[2]), reward))
  expect(library.issues().join(' ')).toContain('only appear once')
  expect(draft.free[0]).toBeNull()
  expect(winterSeason.free[0]).toBe(reward)
})

it('allows incomplete saves and retries lost acknowledgments with the same operation ID', async () => {
  const { request } = server()
  const library = createSeasonLibrary(request)
  await library.load()
  library.create(false)
  request.mockRejectedValueOnce(new Error('Connection lost'))
  await expect(library.write('save')).rejects.toThrow('Connection lost')
  expect(library.dirty).toBe(true)
  await library.write('save')
  expect(request.mock.calls[1]?.[0]?.operationId).toBe(request.mock.calls[2]?.[0]?.operationId)
  expect(library.dirty).toBe(false)
  expect(library.issues()).toContain('Enter a season title.')
})

it('rejects a mismatched save response without replacing local changes', async () => {
  const { request } = server()
  const library = createSeasonLibrary(request)
  await library.load()
  library.create(false)
  const draft = library.current
  request.mockResolvedValueOnce({ item: { state: 'draft', definition: { ...draft.definition, title: 'Other', revision: 1 } } })
  await expect(library.write('save')).rejects.toThrow('Could not confirm')
  expect(library.current).toBe(draft)
  expect(library.dirty).toBe(true)
})

it('discards the exact saved revision after a local edit without uploading unsaved changes', async () => {
  const { request, writes } = server()
  const library = createSeasonLibrary(request)
  await library.load()
  library.create(false)
  await library.write('save')
  const saved = library.current.definition
  library.update({ ...saved, title: 'Unsaved name' })
  await library.write('cancel')
  expect(writes[1]?.definition).toEqual(saved)
  expect(library.current.state).toBe('cancelled')
})

it('previews, clears and restores live Winter music without publishing and stops playback on leaving Editor', async () => {
  const id = winterSeason.id
  const track = 'turbo-arpeggio-remix'
  const request = vi.fn(async (body?: Record<string, unknown>) => body
    ? { id, track: body.track }
    : { items: [], windows, music: [{ id, track }] })
  const client = createRacerClient(async () => ({ items: [] }))
  vi.spyOn(client.framing, 'read').mockResolvedValue({ revision: 0, cards: {} })
  const studio = createSeasonWorkspace(client, async () => ({ currentWeek: 20815, slots: [] }), vi.fn(), vi.fn(), request)
  requireFixture(document.getElementById('app')).append(studio.element)
  await studio.refresh()
  action('admin-season-view-1').click()
  const select = requireFixture(document.querySelector<HTMLSelectElement>('[aria-label="Home music"]'))
  const preview = requireFixture(document.querySelector('audio'))
  const save = action('season-save-music')
  expect(select.value).toBe(track)
  expect(preview.src).toContain('turbo-arpeggio-remix')
  expect(preview.preload).toBe('none')
  expect(save.disabled).toBe(true)
  select.value = ''
  select.dispatchEvent(new Event('change'))
  expect(preview.src).toContain('main-menu')
  expect(request).toHaveBeenCalledOnce()
  save.click()
  await vi.waitFor(() => expect(save.disabled).toBe(true))
  expect(request).toHaveBeenLastCalledWith({ action: 'music', id, track: null, expectedTrack: track }, 'seasons')
  select.value = track
  select.dispatchEvent(new Event('change'))
  save.click()
  await vi.waitFor(() => expect(save.disabled).toBe(true))
  expect(request).toHaveBeenLastCalledWith({ action: 'music', id, track, expectedTrack: null }, 'seasons')
  const pause = vi.spyOn(preview, 'pause').mockImplementation(() => {})
  vi.spyOn(preview, 'paused', 'get').mockReturnValue(false)
  action('admin-season-view-2').click()
  expect(pause).toHaveBeenCalledOnce()
  studio.dispose()
})

it('keeps season media isolated and preserves dirty draft edits across saves and invalid replies', async () => {
  const { request } = server()
  const library = createSeasonLibrary(request)
  await library.load()
  library.create(false)
  await library.write('save')
  const original = library.current.definition
  const track = 'turbo-arpeggio-remix'
  const poster = { id: 'custom', revision: 'a'.repeat(64) }
  library.update({ ...original, title: 'Unsaved changes' })
  request.mockResolvedValueOnce({ id: winterSeason.id, track })
  await expect(library.saveMusic(track)).rejects.toThrow('Could not confirm')
  expect(library.homeTrack()).toBeNull()
  request.mockResolvedValueOnce({ id: original.id, track })
  await library.saveMusic(track)
  request.mockResolvedValueOnce({ id: original.id, poster })
  await library.savePoster(poster)
  expect(library.current.definition).toEqual({ ...original, title: 'Unsaved changes' })
  expect(library.dirty).toBe(true)
  expect(library.homeTrack()).toBe(track)
  expect(library.poster).toEqual(poster)
  library.select(requireFixture(library.records.find(row => row.definition.id === winterSeason.id)))
  expect(library.homeTrack()).toBeNull()
  expect(library.poster).toBeNull()
})

it('offers published background revisions as independently assignable track rewards', async () => {
  const library = createSeasonLibrary(server().request)
  await library.load()
  library.create(false)
  const item: StudioSummary = { kind: 'card-background', id: 'harbor', label: 'Harbor lights', rarity: 'Common',
    car: 'blue', revision: 'a'.repeat(64), state: 'published', publishedAt: 1, updatedAt: 1 }
  const list = vi.fn(async (): Promise<StudioSummary[]> => [
    item, { ...item, revision: 'b'.repeat(64) }, { ...item, id: 'draft', state: 'draft' },
  ])
  const lineup = createSeasonLineup(async () => ({ revision: 0, cards: {} }), () => library.current.definition,
    definition => { library.update(definition); lineup.refresh() }, list)
  document.body.append(lineup.welcome, lineup.details)
  lineup.refresh()
  action('season-slot-1-free').click()
  await vi.waitFor(() => expect(document.querySelectorAll('[data-action^=season-background-choice-]').length).toBe(4))
  action('season-background-choice-0').click()
  expect(library.current.definition.free[0]).toEqual({ kind: 'background', title: item.label, artwork: { id: item.id, revision: item.revision } })
  action('season-slot-2-free').click()
  await vi.waitFor(() => expect(action('season-background-choice-0').disabled).toBe(true))
  expect(action('season-background-choice-1').disabled).toBe(false)
  action('season-background-choice-1').click()
  expect(library.current.definition.free[1]).toMatchObject({ kind: 'background', artwork: { revision: 'b'.repeat(64) } })
  lineup.suspend()
})
