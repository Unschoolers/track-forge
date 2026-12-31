// @vitest-environment jsdom
import { savedDrift } from '../fixtures/driftEditor'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import type { DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { waitForUpdate } from '../fixtures/waitForUpdate'
import { afterEach, expect, it, vi } from 'vitest'
import type { CloudProgressPort, PublicTrackFilters, PublicTrackListing, PublicTrackSort, PublicTrackVote } from '@/application/progression/cloudProgress'
import type { Friend } from '@/domain/progression/friends'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Preferences } from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { DomUiHost, type UiControllerPort } from '@/ui/uiHost'
import { createTrackMarketModal, createTrackPublicationModal } from '@/ui/modals/trackMarketModal'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { createUiRuntime } from './uiRuntime'

vi.mock('@/infrastructure/export/trackExport', () => ({ serializeSharedTrack: vi.fn(async () => 'signed track') }))
afterEach(() => { document.body.replaceChildren(); vi.clearAllMocks() })

const mine: PublicTrackListing = { trackId: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'My circuit', author: 'Julien', publishedAt: 1, isOwner: true, score: 0, myVote: 0, shortCode: 'A0Z19' }
const other: PublicTrackListing = { ...mine, trackId: 'c'.repeat(64), name: 'Beach', author: 'Alex', isOwner: false,
  shortCode: 'A0Z19', ghostTime: 73.5, tags: ['technical', 'drifting', 'jumps'],
  preview: { environmentId: 'desert', closed: true, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 500, y: 500 }] } }
const ghost = { car: 'blue', laps: 2, time: 30, frames: [] } as unknown as CreatorGhostChallenge
const track = { id: 'mine', name: 'My circuit', origin: 'local' } as Track

function fixture(friendsAllowed = false) {
  let listing: PublicTrackListing = other
  const cloud = {
    snapshot: () => ({ userId: '123', trackBackupsAllowed: true, friendsAllowed, trackChallengesAllowed: friendsAllowed }),
    listPublicTracks: vi.fn(async (_cursor?: string, _sort?: PublicTrackSort, search = '', _filters?: PublicTrackFilters) => ({ items: [mine, listing].filter(item => (`${item.name} ${item.author}`).toLowerCase().includes(search.toLowerCase())) })),
    findPublicTrack: vi.fn<() => Promise<PublicTrackListing | null>>(async () => null),
    publishPublicTrack: vi.fn(async () => mine),
    unpublishPublicTrack: vi.fn(async () => {}),
    downloadPublicTrack: vi.fn(async () => ({ ...other, content: 'downloaded' })),
    creatorFriend: vi.fn<(id: string, request?: boolean) => Promise<Friend | null>>(async () => null),
    actOnFriend: vi.fn(async () => {}),
    reportPublicTrack: vi.fn(async () => {}),
    blockPublicCreator: vi.fn(async () => {}),
    listBlockedCreators: vi.fn(async () => [{ key: 'd'.repeat(64), name: 'Alex' }]),
    unblockPublicCreator: vi.fn(async () => {}),
    votePublicTrack: vi.fn(async (_trackId: string, _revision: string, value: PublicTrackVote) => {
      listing = { ...listing, myVote: value, score: listing.score - listing.myVote + value }
      return listing
    }),
  }
  return { cloud, client: cloud as unknown as CloudProgressPort }
}
function control(root: HTMLElement, action: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  if (!button) throw new Error(`Missing ${action}`)
  return button
}
function browse(friendsAllowed = false, challenge?: (friend: Friend) => void) {
  const { cloud, client } = fixture(friendsAllowed)
  const importCopy = vi.fn(async () => undefined)
  const root = createTrackMarketModal(client, vi.fn(), importCopy, challenge)
  document.body.append(root)
  return { root, cloud, importCopy }
}
function publication(savedGhost: CreatorGhostChallenge | undefined, ready = true, existing = false, onPublishedCode?: (code: string) => void) {
  const { cloud, client } = fixture()
  if (existing) cloud.findPublicTrack.mockResolvedValue(mine)
  const close = () => root.remove()
  const root = createTrackPublicationModal({
    client, track, close, ghost: savedGhost,
    validation: { ready, code: ready ? 'ready' : 'open-loop', message: ready ? 'Ready' : 'Close the circuit' },
    onPublishedCode,
  })
  document.body.append(root)
  return { root, cloud }
}

it.each([true, false])('requires a Drift finish and sends its tape separately (finish %s)', async finished => {
  const { cloud, client } = fixture()
  const driftProof: DriftPublicationProof = { version: 1, car: 'blue', build: DEFAULT_DRIFT_BUILD, controls: [[640, 0, 1, 0, 0]] }
  const course = savedDrift()
  const root = createTrackPublicationModal({ client, track: course, close: vi.fn(), ghost: undefined,
    driftProof: finished ? driftProof : undefined, validation: { ready: true, code: 'ready', message: 'Track ready' } })
  document.body.append(root)
  await waitForUpdate(() => expect(root.textContent).toContain('Not published'))
  expect(root.textContent).not.toContain('creator ghost')
  control(root, 'publication-accept-rules').click()
  const publish = control(root, 'publication-publish')
  expect(publish.disabled).toBe(!finished)
  publish.click()
  if (!finished) {
    expect(root.textContent).toContain('Finish a Drift run')
    expect(cloud.publishPublicTrack).not.toHaveBeenCalled()
    return
  }
  await waitForUpdate(() => expect(cloud.publishPublicTrack).toHaveBeenCalledWith(course.id, 'signed track', '2026-12-03', driftProof))
  expect(serializeSharedTrack).toHaveBeenCalledWith(course, undefined)
})

it('filters Discover to Drift without requiring ghost times', async () => {
  const { root, cloud } = browse()
  const course: PublicTrackListing = { ...mine, isOwner: false, routeKind: 'circuit', drift: { laps: 2, seconds: 45 } }
  cloud.listPublicTracks.mockResolvedValue({ items: [course] })
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenCalled())
  control(root, 'market-filter-toggle').click()
  const kind = control(root, 'market-filter-kind')
  kind.value = 'drift'
  kind.dispatchEvent(new Event('change'))
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'drift' }))
  expect(control(root, 'market-filter-duration').disabled).toBe(true)
  await waitForUpdate(() => expect(control(root, `market-race-${mine.trackId}`).textContent).toContain('Drift'))
  expect(root.textContent).toContain('45 s')
})

it('browses a creator by publication identity rather than their display name', async () => {
  const { root, cloud } = browse()
  cloud.listPublicTracks.mockImplementation(async (_cursor, _sort, _search, filters) => ({ items: filters?.creatorOf ? [other] : [mine, other] }))
  await waitForUpdate(() => expect(root.textContent).toContain('Beach'))
  control(root, `market-creator-${other.trackId}`).click()
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all', creatorOf: other.trackId }))
  await waitForUpdate(() => expect(root.querySelectorAll('.market-card')).toHaveLength(1))
  expect(root.textContent).toContain('Tracks by Alex')
  control(root, 'market-clear-creator').click()
  await waitForUpdate(() => expect(root.querySelectorAll('.market-card')).toHaveLength(2))
})

it('automatically browses public tracks and shows author and votes instead of publishing controls', async () => {
  const { root, cloud } = browse()
  await waitForUpdate(() => expect(root.textContent).toContain('Beach'))
  expect(cloud.listPublicTracks).toHaveBeenCalledWith(undefined, 'top', '', { kind: 'all' })
  expect(root.textContent).toContain('Alex')
  expect(root.textContent).toContain('#A0Z19')
  expect(root.textContent).toContain('01:13.500 · medium')
  expect(root.textContent).toContain('Technical · Jumps')
  const trackDetails = root.querySelector<HTMLDetailsElement>('.market-track-metadata')
  expect(trackDetails?.open).toBe(false)
  expect(trackDetails?.querySelector('summary')?.textContent).toBe('Track details')
  expect(trackDetails?.querySelector('.market-track-tags')?.textContent).toBe('Technical · Jumps')
  expect(root.querySelectorAll('.track-list > .track-card')).toHaveLength(2)
  expect(root.querySelector('.track-card .track-preview-route')?.getAttribute('d')).toBe('M 0 0L 1000 0L 500 500 Z'.replaceAll('L', ' L'))
  expect(root.querySelector('.track-card .track-environment-dot[data-environment="desert"]')).not.toBeNull()
  expect(root.querySelector('.track-card .track-card-name')?.textContent).toBe('My circuit')
  expect(root.querySelector('.market-preview-unavailable')).not.toBeNull()
  expect(cloud.downloadPublicTrack).not.toHaveBeenCalled()
  expect(root.querySelectorAll('.market-filter')).toHaveLength(3)
  expect(root.querySelector('[data-action="publication-publish"]')).toBeNull()
  expect(root.querySelector(`[data-action="market-vote-up-${mine.trackId}"]`)).toBeNull()
  expect(root.querySelector(`[data-action="market-download-${mine.trackId}"]`)).toBeNull()
  expect(root.textContent).toContain('Published by you')
  await waitForUpdate(() => expect(control(root, 'market-sort-new').disabled).toBe(false))
  control(root, 'market-sort-new').click()
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'new', '', { kind: 'all' }))
})

it('sets, reverses and withdraws one vote, updating the score after server acknowledgement', async () => {
  const { root, cloud } = browse()
  const up = `market-vote-up-${other.trackId}`, down = `market-vote-down-${other.trackId}`
  await waitForUpdate(() => expect(control(root, up).disabled).toBe(false))
  control(root, up).click()
  await waitForUpdate(() => expect(control(root, up).getAttribute('aria-pressed')).toBe('true'))
  expect(cloud.votePublicTrack).toHaveBeenLastCalledWith(other.trackId, other.revision, 1)
  expect(root.querySelector('[aria-label="Score 1"]')).not.toBeNull()
  await waitForUpdate(() => expect(control(root, down).disabled).toBe(false))
  control(root, down).click()
  await waitForUpdate(() => expect(control(root, down).getAttribute('aria-pressed')).toBe('true'))
  expect(root.querySelector('[aria-label="Score -1"]')).not.toBeNull()
  await waitForUpdate(() => expect(control(root, down).disabled).toBe(false))
  control(root, down).click()
  await waitForUpdate(() => expect(control(root, down).getAttribute('aria-pressed')).toBe('false'))
  expect(cloud.votePublicTrack).toHaveBeenLastCalledWith(other.trackId, other.revision, 0)
})

it('uses compact icon controls and reveals inline filters only on request', async () => {
  const { root, cloud } = browse()
  const refresh = control(root, 'market-list')
  const filter = control(root, 'market-filter-toggle')
  const panel = root.querySelector<HTMLElement>('#market-filters')
  expect(panel?.hidden).toBe(true)
  expect(filter.getAttribute('aria-expanded')).toBe('false')
  expect(refresh.getAttribute('aria-label')).toBe('Refresh tracks')
  expect(refresh.querySelector('svg')).not.toBeNull()
  expect(root.querySelector('[data-action="market-back"]')).toBeNull()
  await waitForUpdate(() => expect(root.textContent).toContain('Beach'))
  await waitForUpdate(() => expect(filter.disabled).toBe(false))
  filter.click()
  expect(panel?.hidden).toBe(false)
  expect(filter.getAttribute('aria-expanded')).toBe('true')
  filter.click()
  expect(panel?.hidden).toBe(true)
  refresh.click()
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenCalledTimes(2))
})

it('applies discovery filters to the server request and resets cursor history', async () => {
  const { root, cloud } = browse()
  cloud.listPublicTracks.mockImplementation(async (cursor, _sort, _search, _filters) => ({ items: [other], ...(!cursor ? { cursor: 'page-2' } : {}) }))
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenCalled())
  await waitForUpdate(() => expect(control(root, 'market-filter-environment').disabled).toBe(false))
  control(root, 'market-more').click()
  await waitForUpdate(() => expect(root.textContent).toContain('Page 2'))
  control(root, 'market-filter-toggle').click()
  const environment = root.querySelector<HTMLSelectElement>('[data-action="market-filter-environment"]')
  const duration = root.querySelector<HTMLSelectElement>('[data-action="market-filter-duration"]')
  expect(root.querySelector('[data-action="market-filter-tag-drifting"]')).toBeNull()
  const tag = root.querySelector<HTMLInputElement>('[data-action="market-filter-tag-technical"]')
  const secondTag = root.querySelector<HTMLInputElement>('[data-action="market-filter-tag-jumps"]')
  const thirdTag = root.querySelector<HTMLInputElement>('[data-action="market-filter-tag-bridges"]')
  const fourthTag = root.querySelector<HTMLInputElement>('[data-action="market-filter-tag-off-road"]')
  if (!environment || !duration || !tag || !secondTag || !thirdTag || !fourthTag) throw new Error('Missing discovery filters')
  environment.value = 'desert'
  environment.dispatchEvent(new Event('change', { bubbles: true }))
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all', environment: 'desert' }))
  expect(root.textContent).toContain('Page 1')
  await waitForUpdate(() => expect(environment.disabled).toBe(false))
  duration.value = 'medium'
  duration.dispatchEvent(new Event('change', { bubbles: true }))
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all', environment: 'desert', duration: 'medium' }))
  await waitForUpdate(() => expect(duration.disabled).toBe(false))
  tag.checked = true
  tag.dispatchEvent(new Event('change', { bubbles: true }))
  secondTag.checked = true
  secondTag.dispatchEvent(new Event('change', { bubbles: true }))
  await waitForUpdate(() => expect(secondTag.disabled).toBe(false))
  thirdTag.checked = true
  thirdTag.dispatchEvent(new Event('change', { bubbles: true }))
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all', environment: 'desert', duration: 'medium', tag: ['technical', 'jumps', 'bridges'] }))
  expect(fourthTag.disabled).toBe(true)
})

it('normalizes a displayed code search with a leading hash and lowercase letters', async () => {
  const { root, cloud } = browse()
  await waitForUpdate(() => expect(root.textContent).toContain('Beach'))
  await waitForUpdate(() => expect(control(root, 'market-search-toggle').disabled).toBe(false))
  control(root, 'market-search-toggle').click()
  const search = root.querySelector<HTMLInputElement>('[data-action="market-search-input"]')
  if (!search) throw new Error('Missing search input')
  search.value = '#a0z19'
  control(root, 'market-search-submit').click()
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', 'A0Z19', { kind: 'all' }))
})

it('offers Race as the primary circuit action and keeps a separate save-only action', async () => {
  const { root, cloud, importCopy } = browse()
  const race = `market-race-${other.trackId}`
  await waitForUpdate(() => expect(control(root, race).disabled).toBe(false))
  expect(control(root, race).textContent).toBe('Race')
  expect(control(root, race).classList.contains('tf-menu-action--primary')).toBe(true)
  expect(control(root, `market-download-${other.trackId}`).textContent).toBe('Save to library')
  const save = control(root, `market-download-${other.trackId}`)
  expect(save.classList.contains('market-card-save')).toBe(true)
  expect(save.getAttribute('aria-label')).toContain('Save to library')
  expect(save.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  expect(control(root, race).dataset.menuActionIntent).toBe('primary')
  const card = control(root, race).closest('.market-card')
  expect(card?.querySelector('.market-card-content')?.textContent).not.toContain('Creator ghost')
  expect(card?.querySelector('.market-creator-link')?.getAttribute('title')).toBe(other.author)

  expect(root.querySelector(`[data-action="market-race-${mine.trackId}"]`)).toBeNull()
  control(root, race).click()
  await waitForUpdate(() => expect(importCopy).toHaveBeenCalledWith({ content: 'downloaded', owner: '123', epoch: undefined, isCurrent: expect.any(Function), shortCode: 'A0Z19', intent: 'race' }))
  expect(cloud.downloadPublicTrack).toHaveBeenCalledOnce()
})

it.each(['market-race-', 'market-download-'])('refreshes a changed publication before accepting %s', async prefix => {
  const { root, cloud, importCopy } = browse()
  const action = prefix + other.trackId
  await waitForUpdate(() => expect(control(root, action).disabled).toBe(false))
  const updated = { ...other, revision: 'd'.repeat(64), name: 'Updated Beach', ghostTime: 80 }
  cloud.downloadPublicTrack.mockResolvedValue({ ...updated, content: 'updated content' })
  cloud.listPublicTracks.mockResolvedValue({ items: [mine, updated] })
  control(root, action).click()
  await waitForUpdate(() => expect(root.textContent).toContain('Track updated. Review the refreshed listing'))
  await waitForUpdate(() => expect(root.textContent).toContain('Updated Beach'))
  expect(root.textContent).toContain('01:20.000')
  expect(importCopy).not.toHaveBeenCalled()
  expect(cloud.listPublicTracks).toHaveBeenCalledTimes(2)
  expect(control(root, action).disabled).toBe(false)
  expect(control(root, action).hasAttribute('aria-disabled')).toBe(false)
  control(root, action).click()
  await waitForUpdate(() => expect(importCopy).toHaveBeenCalledOnce())
  expect(importCopy).toHaveBeenCalledWith(expect.objectContaining({ content: 'updated content' }))
})

it('downloads through the existing import path and ignores a late response after close', async () => {
  const { root, cloud, importCopy } = browse()
  const download = `market-download-${other.trackId}`
  await waitForUpdate(() => expect(control(root, download).disabled).toBe(false))
  control(root, download).click()
  await waitForUpdate(() => expect(importCopy).toHaveBeenCalledWith({ content: 'downloaded', owner: '123', epoch: undefined, isCurrent: expect.any(Function), shortCode: 'A0Z19' }))
  await waitForUpdate(() => expect(control(root, download).disabled).toBe(false))
  let finish!: (item: PublicTrackListing & { content: string }) => void
  cloud.downloadPublicTrack.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  control(root, download).click()
  root.remove()
  finish({ ...other, content: 'cancelled' })
  await waitForUpdate(() => expect(cloud.downloadPublicTrack).toHaveBeenCalledTimes(2))
  expect(importCopy).toHaveBeenCalledTimes(1)
  expect(root.textContent).not.toContain('cancelled')
})

it('keeps the filtered second page, focus and scroll through a deferred failed import, then allows retry', async () => {
  const { root, cloud, importCopy } = browse()
  cloud.listPublicTracks.mockImplementation(async (cursor, _sort, search = '') => ({
    items: cursor && search === 'alex' ? [{ ...other, name: 'Alex Coast' }] : [mine],
    ...(cursor ? {} : { cursor: 'page-2' }),
  }))
  await waitForUpdate(() => expect(root.querySelectorAll('.track-card')).toHaveLength(1))
  control(root, 'market-search-toggle').click()
  const search = root.querySelector<HTMLInputElement>('[data-action="market-search-input"]')
  if (!search) throw new Error('Missing search input')
  search.value = 'alex'
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', 'alex', { kind: 'all' }))
  await waitForUpdate(() => expect(control(root, 'market-more').disabled).toBe(false))
  control(root, 'market-more').click()
  await waitForUpdate(() => expect(root.textContent).toContain('Page 2'))
  const download = control(root, `market-download-${other.trackId}`)
  const body = root.querySelector<HTMLElement>('.modal-body')
  if (!body) throw new Error('Missing marketplace body')
  body.scrollTop = 147
  download.focus()
  let rejectImport!: (error: Error) => void
  importCopy.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectImport = reject }))
  download.click()
  await waitForUpdate(() => expect(download.getAttribute('aria-disabled')).toBe('true'))
  expect(root.querySelector('[data-action="market-search-input"]')).toBe(search)
  expect(document.activeElement).toBe(download)
  expect(body.scrollTop).toBe(147)
  expect(root.textContent).toContain('Page 2')
  expect(search.value).toBe('alex')
  rejectImport(new Error('Library write failed.'))
  await waitForUpdate(() => expect(root.textContent).toContain('Library write failed.'))
  expect(root.querySelector('[data-action="market-search-input"]')).toBe(search)
  expect(control(root, `market-download-${other.trackId}`)).toBe(download)
  expect(root.textContent).toContain('Page 2')
  expect(search.value).toBe('alex')
  expect(download.hasAttribute('aria-disabled')).toBe(false)
  importCopy.mockImplementationOnce(async () => undefined)
  download.click()
  await waitForUpdate(() => expect(root.textContent).toContain('Imported a read-only copy'))
})

it('keeps the mounted marketplace node while its host receives import progress', async () => {
  const { client } = fixture()
  let canBackUp = true
  const hostClient = { ...client, snapshot: () => ({ userId: '123', trackBackupsAllowed: canBackUp }) } as CloudProgressPort
  const route = createStarterTrack(asTrackId('market-host'), 1)
  const preferences: Preferences = { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }
  let state: AppSnapshot = {
    mode: 'home', paused: false, overlay: { type: 'track-market' }, tracks: [route], currentTrack: route,
    editor: createEditorState(route.points, route.trees),
    editorUi: { tool: 'draw', surface: 'street', structure: 'overpass', terrainBrush: { mode: 'raise', radius: 48 }, grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null },
    preferences, scoresByTrack: {}, notice: null,
  }
  let changed!: (next: AppSnapshot) => void
  let finishImport!: () => void
  const controller: UiControllerPort = {
    snapshot: () => state,
    dispatch: vi.fn<(command: AppCommand) => void>(),
    importMarketplaceTrack: vi.fn(() => new Promise<void>(resolve => { finishImport = resolve })),
    subscribe: listener => { changed = listener; return () => undefined },
  }
  const root = document.createElement('div')
  document.body.append(root)
  const runtime = { ...createUiRuntime(), cloudProgress: hostClient }
  const host = new DomUiHost(root, controller, runtime)
  host.mount()
  try {
    const modal = root.querySelector('.track-market-modal')
    await waitForUpdate(() => expect(control(root, `market-download-${other.trackId}`).disabled).toBe(false))
    control(root, `market-download-${other.trackId}`).click()
    await waitForUpdate(() => expect(controller.importMarketplaceTrack).toHaveBeenCalled())
    state = { ...state, notice: 'Import is committing.' }
    changed(state)
    expect(root.querySelector('.track-market-modal')).toBe(modal)
    expect(root.textContent).toContain('Page 1')
    finishImport()
    await waitForUpdate(() => expect(control(root, `market-download-${other.trackId}`).disabled).toBe(false))
    canBackUp = false
    state = { ...state, notice: 'Capability changed.' }
    changed(state)
    const unavailableModal = root.querySelector('.track-market-modal')
    expect(unavailableModal).not.toBe(modal)
    expect(unavailableModal?.textContent).toContain('Marketplace unavailable')
    canBackUp = true
    state = { ...state, mode: 'editor' }
    changed(state)
    expect(root.querySelector('.track-market-modal')).not.toBe(unavailableModal)
  } finally { host.destroy() }
})

it.each([
  { label: 'Publish track', existing: false },
  { label: 'Update publication', existing: true },
])('closes after the server acknowledges "$label"', async ({ label, existing }) => {
  const publishedCode = vi.fn()
  const { root, cloud } = publication(ghost, true, existing, publishedCode)
  let acknowledge!: (listing: PublicTrackListing) => void
  cloud.publishPublicTrack.mockReturnValueOnce(new Promise(resolve => { acknowledge = resolve }))
  await waitForUpdate(() => expect(control(root, 'publication-accept-rules').disabled).toBe(false))
  const publish = control(root, 'publication-publish')
  expect(publish.textContent).toBe(label)
  expect(publish.disabled).toBe(true)
  expect(root.querySelector('select')).toBeNull()
  control(root, 'publication-accept-rules').click()
  publish.click()
  await waitForUpdate(() => expect(cloud.publishPublicTrack).toHaveBeenCalledWith('mine', 'signed track', '2026-12-03'))
  expect(serializeSharedTrack).toHaveBeenCalledWith(track, ghost)
  expect(root.isConnected).toBe(true)
  expect(publish.disabled).toBe(true)
  acknowledge(mine)
  await waitForUpdate(() => expect(root.isConnected).toBe(false))
  expect(publishedCode).toHaveBeenCalledWith('A0Z19')
})

it('forwards a server-issued code from existing status and successful publication', async () => {
  const publishedCode = vi.fn()
  const { root, cloud } = publication(ghost, true, true, publishedCode)
  await waitForUpdate(() => expect(publishedCode).toHaveBeenCalledWith('A0Z19'))
  cloud.publishPublicTrack.mockResolvedValueOnce({ ...mine, shortCode: 'Z9X81' })
  const publish = control(root, 'publication-publish')
  control(root, 'publication-accept-rules').click()
  publish.click()
  await waitForUpdate(() => expect(root.isConnected).toBe(false))
  expect(publishedCode).toHaveBeenLastCalledWith('Z9X81')
})

it('keeps the publication dialog open with an error so the player can retry', async () => {
  const { root, cloud } = publication(ghost)
  cloud.publishPublicTrack.mockRejectedValueOnce(new Error('Could not publish the track.'))
  await waitForUpdate(() => expect(control(root, 'publication-accept-rules').disabled).toBe(false))
  const publish = control(root, 'publication-publish')
  control(root, 'publication-accept-rules').click()
  publish.click()
  await waitForUpdate(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Could not publish the track.'))
  expect(root.isConnected).toBe(true)
  expect(publish.disabled).toBe(false)
  publish.click()
  await waitForUpdate(() => expect(root.isConnected).toBe(false))
})

it('unpublishes the exact owned listing', async () => {
  const { root, cloud } = publication(ghost, true, true)
  const unpublish = control(root, 'publication-unpublish')
  await waitForUpdate(() => expect(unpublish.hidden).toBe(false))
  unpublish.click()
  await waitForUpdate(() => expect(cloud.unpublishPublicTrack).toHaveBeenCalledWith(mine.trackId))
})

it('blocks publishing incomplete tracks or missing ghosts, without blocking unpublish', async () => {
  const noGhost = publication(undefined, true, true)
  await waitForUpdate(() => expect(control(noGhost.root, 'publication-unpublish').disabled).toBe(false))
  expect(noGhost.root.textContent).toContain('Complete a race')
  expect(control(noGhost.root, 'publication-publish').disabled).toBe(true)
  expect(noGhost.cloud.publishPublicTrack).not.toHaveBeenCalled()
  const unfinished = publication(ghost, false)
  await waitForUpdate(() => expect(unfinished.cloud.findPublicTrack).toHaveBeenCalled())
  expect(unfinished.root.textContent).toContain('Close the circuit')
  expect(control(unfinished.root, 'publication-publish').disabled).toBe(true)
})

it('searches across the public catalog by creator and clears the search on close', async () => {
  const { root, cloud } = browse()
  await waitForUpdate(() => {
    expect(root.querySelectorAll('.track-card')).toHaveLength(2)
    expect(control(root, 'market-search-toggle').disabled).toBe(false)
  })
  control(root, 'market-search-toggle').click()
  const input = root.querySelector<HTMLInputElement>('[data-action="market-search-input"]')
  if (!input) throw new Error('Missing market search input')
  expect(input.hidden).toBe(false)
  input.value = 'alex'
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', 'alex', { kind: 'all' }))
  await waitForUpdate(() => expect(root.querySelectorAll('.track-card')).toHaveLength(1))
  expect(root.textContent).toContain('Beach')
  await waitForUpdate(() => expect(control(root, 'market-search-toggle').disabled).toBe(false))
  control(root, 'market-search-toggle').click()
  await waitForUpdate(() => expect(cloud.listPublicTracks).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all' }))
  await waitForUpdate(() => expect(root.querySelectorAll('.track-card')).toHaveLength(2))
})

it('replaces page tiles rather than accumulating thousands of cards', async () => {
  const { client } = fixture()
  const listPublicTracks = vi.fn(async (cursor?: string) => {
    const start = Number(cursor ?? 0)
    return { items: Array.from({ length: 25 }, (_, i) => ({
      ...other, trackId: String(start + i).padStart(64, '0'), name: `Circuit ${start + i}`,
    })), ...(start + 25 < 10_000 ? { cursor: String(start + 25) } : {}) }
  })
  const root = createTrackMarketModal({ ...client, listPublicTracks }, vi.fn(), vi.fn(async () => undefined))
  document.body.append(root)
  await waitForUpdate(() => expect(control(root, 'market-more').disabled).toBe(false))
  expect(root.querySelectorAll('.track-card')).toHaveLength(25)
  control(root, 'market-more').click()
  await waitForUpdate(() => expect(root.querySelector('.market-page-label')?.textContent).toBe('Page 2'))
  expect(root.querySelectorAll('.track-card')).toHaveLength(25)
  expect(root.querySelector('.track-card-name')?.textContent).toBe('Circuit 25')
  expect(listPublicTracks).toHaveBeenLastCalledWith('25', 'top', '', { kind: 'all' })
  control(root, 'market-previous').click()
  await waitForUpdate(() => expect(root.querySelector('.market-page-label')?.textContent).toBe('Page 1'))
  expect(root.querySelectorAll('.track-card')).toHaveLength(25)
  expect(root.querySelector('.track-card-name')?.textContent).toBe('Circuit 0')
})

it('reports a creator with the current revision and allows blocking and unblocking', async () => {
  const { root, cloud } = browse()
  const id = other.trackId
  await waitForUpdate(() => expect(control(root, `market-safety-${id}`).disabled).toBe(false))
  const safety = control(root, `market-safety-${id}`)
  expect(safety.classList.contains('market-card-more')).toBe(true)
  expect(safety.getAttribute('aria-label')).toBe('Creator actions')
  expect(safety.getAttribute('aria-expanded')).toBe('false')
  expect(safety.querySelector('svg')).not.toBeNull()
  control(root, `market-safety-${id}`).click()
  expect(control(root, `market-safety-${id}`).getAttribute('aria-expanded')).toBe('true')
  expect(root.querySelector(`[data-action="market-report-creator-${id}"]`)).toBeNull()
  control(root, `market-moderation-${id}`).click()
  control(root, `market-report-creator-${id}`).click()
  control(root, `market-report-send-${id}`).click()
  await waitForUpdate(() => expect(cloud.reportPublicTrack).toHaveBeenCalledWith(id, other.revision, 'creator', 'harassment'))
  await waitForUpdate(() => expect(root.textContent).toContain('Report sent for review.'))
  await waitForUpdate(() => expect(control(root, `market-safety-${id}`).disabled).toBe(false))
  control(root, `market-safety-${id}`).click()
  control(root, `market-moderation-${id}`).click()
  control(root, `market-block-${id}`).click()
  await waitForUpdate(() => expect(cloud.blockPublicCreator).toHaveBeenCalledWith(id))
  await waitForUpdate(() => expect(control(root, 'market-blocked-creators').disabled).toBe(false))
  expect(root.querySelector('.market-toolbar [data-action="market-blocked-creators"]')).toBeNull()
  const disclosure = root.querySelector<HTMLDetailsElement>('.market-community-safety')
  if (!disclosure) throw new Error('Missing community safety disclosure')
  expect(disclosure.open).toBe(false)
  expect(cloud.listBlockedCreators).not.toHaveBeenCalled()
  disclosure.open = true
  control(root, 'market-blocked-creators').click()
  const key = 'd'.repeat(64)
  await waitForUpdate(() => expect(control(root, `market-unblock-${key}`).disabled).toBe(false))
  control(root, `market-unblock-${key}`).click()
  await waitForUpdate(() => expect(cloud.unblockPublicCreator).toHaveBeenCalledWith(key))
})

it('prioritizes creator friendship, resolves by track ID, and never offers self-friending', async () => {
  const { root, cloud } = browse(true)
  const id = other.trackId
  const pending: Friend = { id: '00000000-0000-4000-8000-000000000001', name: 'Renamed Alex', state: 'outgoing' }
  cloud.creatorFriend.mockResolvedValueOnce(null).mockResolvedValueOnce(pending)
  await waitForUpdate(() => expect(control(root, `market-safety-${id}`).disabled).toBe(false))
  expect(root.querySelector(`[data-action="market-safety-${mine.trackId}"]`)).toBeNull()
  control(root, `market-safety-${id}`).click()
  await waitForUpdate(() => expect(control(root, `market-friend-${id}`).textContent).toBe('Add friend'))
  expect(root.querySelector(`[data-action="market-report-creator-${id}"]`)).toBeNull()
  expect(cloud.creatorFriend).toHaveBeenCalledWith(id)
  control(root, `market-friend-${id}`).click()
  await waitForUpdate(() => expect(control(root, `market-friend-${id}`).textContent).toBe('Request sent'))
  expect(control(root, `market-friend-${id}`).disabled).toBe(true)
  expect(cloud.creatorFriend).toHaveBeenCalledWith(id, true)
})

it('accepts incoming requests and reuses the challenge flow only for accepted friends', async () => {
  const challenge = vi.fn()
  const { root, cloud } = browse(true, challenge)
  const id = other.trackId
  const incoming: Friend = { id: '00000000-0000-4000-8000-000000000001', name: 'Alex', state: 'incoming' }
  const accepted: Friend = { ...incoming, state: 'accepted' }
  cloud.creatorFriend.mockResolvedValueOnce(incoming).mockResolvedValueOnce(accepted)
  await waitForUpdate(() => expect(control(root, `market-safety-${id}`).disabled).toBe(false))
  control(root, `market-safety-${id}`).click()
  await waitForUpdate(() => expect(control(root, `market-friend-${id}`).textContent).toBe('Accept request'))
  expect(root.querySelector(`[data-action="market-challenge-${id}"]`)).toBeNull()
  control(root, `market-friend-${id}`).click()
  await waitForUpdate(() => expect(control(root, `market-friend-${id}`).textContent).toBe('Already friends'))
  expect(cloud.actOnFriend).toHaveBeenCalledWith(incoming.id, 'accept')
  control(root, `market-challenge-${id}`).click()
  expect(challenge).toHaveBeenCalledWith(accepted)
})

it('marks only the selected Discover card expanded and clears it on collapse', async () => {
  const { root } = browse()
  const action = `market-safety-${other.trackId}`
  await waitForUpdate(() => expect(control(root, action).disabled).toBe(false))
  expect(root.querySelectorAll('.market-card-expanded')).toHaveLength(0)
  control(root, action).click()
  expect(root.querySelectorAll('.market-card-expanded')).toHaveLength(1)
  expect(control(root, action).closest('.market-card')?.classList.contains('market-card-expanded')).toBe(true)
  expect(root.querySelectorAll('.market-card')).toHaveLength(2)
  control(root, action).click()
  expect(root.querySelectorAll('.market-card-expanded')).toHaveLength(0)
})
