// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { createTrackSigningKey, serializeSignedTrack } from '@/application/library/trackSignature'
import { decodeRecoveryTrack } from '@/ui/admin/cupDraftRecovery'
import { asTrackId } from '@/domain/model'
import { newSeason } from '@/domain/progression/seasonDefinition'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { encodeTrackFile } from '@/domain/track/trackFile'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import type { SeasonRequest } from '@/ui/admin/seasonStudio/library'
import { createSeasonWorkspace } from '@/ui/admin/seasonStudio/workspace'
import { bindStudioOwner } from '@/ui/admin/studioRecovery'
import { requireFixture } from '../fixtures/requireFixture'

const owner = 'b'.repeat(64)
const cupKey = `wheeligans:studio:v1:${owner}:cup:new`
const seasonKey = `wheeligans:studio:v1:${owner}:season:new`

beforeEach(() => { localStorage.clear(); bindStudioOwner(owner) })
afterEach(() => { bindStudioOwner(); localStorage.clear(); document.body.replaceChildren(); vi.unstubAllGlobals() })

function action(root: HTMLElement, id: string) {
  return requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
}
function cupTitle(root: HTMLElement) {
  return requireFixture(root.querySelector<HTMLInputElement>('.admin-cup-composer input[type=text], .admin-cup-composer input:not([type])'))
}
function edit(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input'))
}
function stored(key: string) { return requireFixture(localStorage.getItem(key)) }
function file(root: HTMLElement, index: number, content: string) {
  const input = requireFixture(root.querySelectorAll<HTMLInputElement>('input[accept*=".trackforge"]')[index])
  Object.defineProperty(input, 'files', { value: [{ size: content.length, text: async () => content }] })
  input.dispatchEvent(new Event('change'))
}

it('restores a partial Cup with verified track settings, preserves the event ID, and prompts for invalid files', async () => {
  const server = vi.fn()
  const first = createCupDraftPanel(server, () => true)
  document.body.append(first.element)
  const track = requireFixture(OFFICIAL_COURSES[0]).track
  edit(cupTitle(first.element), 'First Cup')
  file(first.element, 0, encodeTrackFile(track))
  file(first.element, 1, '{not-track-json}')
  const light = requireFixture(first.element.querySelector<HTMLSelectElement>('[aria-label="Lighting"]'))
  light.value = 'night'
  light.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(stored(cupKey)).toContain('"incomplete":true'))
  const eventId = first.element.querySelector<HTMLInputElement>('input[readonly]')?.value
  first.dispose()
  first.element.remove()
  const second = createCupDraftPanel(server, () => true)
  document.body.append(second.element)
  expect(cupTitle(second.element).value).toBe('')
  action(second.element, 'admin-restore-copy').click()
  await vi.waitFor(() => expect(cupTitle(second.element).value).toBe('First Cup'))
  expect(second.element.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(eventId)
  expect(second.element.querySelector<HTMLSelectElement>('[aria-label="Lighting"]')?.value).toBe('night')
  expect(second.element.textContent).toContain(track.name)
  expect(second.element.textContent).toContain('Reselect any track')
  expect(server).not.toHaveBeenCalled()
  second.dispose()
})

it('leaves extra track fields out of device storage and restores the remaining Cup edit', async () => {
  const server = vi.fn()
  const first = createCupDraftPanel(server, () => true)
  document.body.append(first.element)
  const track = requireFixture(OFFICIAL_COURSES[0]).track
  const marker = 'private-example-field'
  const canonical = encodeTrackFile(track)
  const extendedEnvelope = `{"privateMetadata":"${marker}",${canonical.slice(1)}`
  const nested = encodeTrackFile({ ...track, points: track.points.map(point => ({ ...point, privateMetadata: marker })) })
  const duplicate = canonical.replace('"track":{', `"track":{"name":"${marker}",`)
  edit(cupTitle(first.element), 'Safe Cup edits')
  file(first.element, 0, extendedEnvelope)
  file(first.element, 1, nested)
  file(first.element, 2, duplicate)
  await vi.waitFor(() => {
    expect(stored(cupKey).match(/"incomplete":true/g)).toHaveLength(3)
    expect(stored(cupKey)).not.toContain(marker)
  })
  first.dispose()
  first.element.remove()
  const second = createCupDraftPanel(server, () => true)
  document.body.append(second.element)
  action(second.element, 'admin-restore-copy').click()
  await vi.waitFor(() => expect(cupTitle(second.element).value).toBe('Safe Cup edits'))
  expect(second.element.textContent).toContain('Reselect any track')
  expect(second.element.textContent).not.toContain(track.name)
  expect(server).not.toHaveBeenCalled()
  second.dispose()
})

it('recovers an ordinary signed track byte for byte and rejects signed extra fields', async () => {
  vi.stubGlobal('crypto', webcrypto)
  const track = { ...requireFixture(OFFICIAL_COURSES[0]).track, origin: 'local' as const,
    id: asTrackId('11234567-0123-4123-8123-0123456789ab'),
    creator: { id: '21234567-0123-4123-8123-0123456789ab', name: 'Course author' } }
  const signed = await serializeSignedTrack(track, createTrackSigningKey)
  expect((await decodeRecoveryTrack(signed))?.name).toBe(track.name)
  const augmented = { ...track, points: track.points.map(point => ({ ...point, accountData: 'test-ignored-field' })) }
  const signedExtra = await serializeSignedTrack(augmented, createTrackSigningKey)
  expect(await decodeRecoveryTrack(signedExtra)).toBeUndefined()
  const accountAttribution = { ...track, creator: { ...track.creator, id: '12345678901234567890' } }
  expect(await decodeRecoveryTrack(await serializeSignedTrack(accountAttribution, createTrackSigningKey))).toBeUndefined()
  const studio = createCupDraftPanel(vi.fn(), () => true)
  document.body.append(studio.element)
  file(studio.element, 0, signed)
  await vi.waitFor(() => expect(stored(cupKey)).toContain(JSON.stringify(signed)))
  studio.dispose()
})

it('blocks a stale Cup base without applying or discarding the stored copy', async () => {
  const base = 'a'.repeat(64)
  const copy = { saved: Date.now(), draft: { version: 1, title: 'Later Cup', date: '', car: 'blue', eventId: 'later-cup',
    suffix: 'b'.repeat(16), base, skin: '', rank: 1, racer: '', rounds: [{ settings: { laps: 1, lighting: 'day', weather: 'clear' }, track: null, timer: null }] } }
  const server = vi.fn().mockResolvedValue({ deleted: true })
  localStorage.setItem(cupKey, JSON.stringify(copy))
  const { element } = createCupDraftPanel(server, () => true)
  document.body.append(element)
  action(element, 'admin-restore-copy').click()
  await vi.waitFor(() => expect(element.textContent).toContain('copy no longer matches'))
  expect(server).toHaveBeenCalledExactlyOnceWith({ action: 'open', id: base })
  expect(cupTitle(element).value).toBe('')
  expect(stored(cupKey)).toBe(JSON.stringify(copy))
})

function seasonStudio(request: SeasonRequest) {
  const client = createRacerClient(async () => ({ items: [] }))
  vi.spyOn(client.framing, 'read').mockResolvedValue({ revision: 0, cards: {} })
  return createSeasonWorkspace(client, async () => ({ currentWeek: 20815, slots: [] }), vi.fn(), vi.fn(), request)
}
function seasonTitle(root: HTMLElement) { return root.querySelector<HTMLInputElement>('[aria-label="Season title"]') }

it('offers to recover an incomplete Season and never saves it on restore', async () => {
  const request = vi.fn().mockResolvedValue({ items: [], windows: [] })
  const first = seasonStudio(request)
  document.body.append(first.element)
  await first.refresh()
  action(first.element, 'admin-season-view-1').click()
  action(first.element, 'season-new').click()
  edit(requireFixture(seasonTitle(first.element)), '  Working title  ')
  expect(stored(seasonKey)).toContain('  Working title  ')
  first.dispose()
  first.element.remove()
  const second = seasonStudio(request)
  document.body.append(second.element)
  await second.refresh()
  action(second.element, 'admin-season-view-1').click()
  expect(seasonTitle(second.element)).toBeNull()
  action(second.element, 'admin-restore-copy').click()
  await vi.waitFor(() => expect(seasonTitle(second.element)?.value).toBe('  Working title  '))
  expect(action(second.element, 'season-publish').disabled).toBe(true)
  expect(request.mock.calls.every(([body]) => body === undefined)).toBe(true)
  second.dispose()
})

it('keeps a stale Season copy pending when its saved revision has changed', async () => {
  const draft = { ...newSeason('01234567-0123-4123-8123-0123456789ab'), title: 'Pending', revision: 1 }
  const copy = JSON.stringify({ saved: Date.now(), draft })
  localStorage.setItem(seasonKey, copy)
  const request = vi.fn().mockResolvedValue({ items: [{ state: 'draft', definition: { ...draft, revision: 2 } }], windows: [] })
  const studio = seasonStudio(request)
  document.body.append(studio.element)
  await studio.refresh()
  action(studio.element, 'admin-season-view-1').click()
  action(studio.element, 'admin-restore-copy').click()
  await vi.waitFor(() => expect(studio.element.textContent).toContain('copy no longer matches'))
  expect(seasonTitle(studio.element)).toBeNull()
  expect(stored(seasonKey)).toBe(copy)
  studio.dispose()
})

it('keeps malformed stored Cup input pending before reading a base or modifying the editor', async () => {
  const malformed = { saved: Date.now(), draft: { version: 1, title: 'Unusable Cup', date: '2027-02-31', car: 'blue',
    eventId: 'unusable-cup', suffix: 'b'.repeat(16), base: 'a'.repeat(64), skin: '', rank: 1, racer: '',
    rounds: [{ settings: { laps: 1, lighting: 'day', weather: 'clear' }, track: null, timer: null }] } }
  const server = vi.fn()
  localStorage.setItem(cupKey, JSON.stringify(malformed))
  const studio = createCupDraftPanel(server, () => true)
  document.body.append(studio.element)
  action(studio.element, 'admin-restore-copy').click()
  await vi.waitFor(() => expect(studio.element.textContent).toContain('copy no longer matches'))
  expect(cupTitle(studio.element).value).toBe('')
  expect(stored(cupKey)).toBe(JSON.stringify(malformed))
  expect(server).not.toHaveBeenCalled()
  studio.dispose()
})
