// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import { createTrackMarketplacePanel } from '@/ui/components/trackMarketplacePanel'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'

vi.mock('@/infrastructure/export/trackExport', () => ({ serializeSharedTrack: vi.fn(async () => 'signed track') }))

const mine = { trackId: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'My circuit', author: 'Julien', authorVerified: true, publishedAt: 1, isOwner: true }
const other = { ...mine, trackId: 'c'.repeat(64), name: 'Beach', author: 'Alex', isOwner: false }
const ghost = { car: 'blue', laps: 2, time: 30, frames: [] } as unknown as CreatorGhostChallenge
const tracks = [
  { id: 'mine', name: 'My circuit', origin: 'local' },
  { id: 'shared', name: 'Shared', origin: 'imported' },
  { id: 'official-1', name: 'Official', origin: 'seeded' },
] as Track[]
function setup(getGhost: (track: Track) => CreatorGhostChallenge | undefined = () => ghost, ready = true) {
  const importCopy = vi.fn()
  const cloud = {
    snapshot: () => ({ userId: '123', trackBackupsAllowed: true }),
    listPublicTracks: vi.fn(async () => ({ items: [mine, other] })),
    publishPublicTrack: vi.fn(async () => mine),
    unpublishPublicTrack: vi.fn(async () => {}),
    downloadPublicTrack: vi.fn(async () => ({ ...other, content: 'downloaded' })),
  }
  const root = createTrackMarketplacePanel(cloud as unknown as CloudProgressPort, tracks, importCopy, getGhost, () => ({ ready, code: ready ? 'ready' : 'open-loop', message: ready ? 'Ready' : 'Close the circuit' }))
  document.body.append(root)
  return { root, cloud, importCopy }
}

it('lists public tracks with authors, and only offers unpublish on your own', async () => {
  const { root } = setup()
  root.querySelector<HTMLButtonElement>('[data-action="market-list"]')?.click()
  await vi.waitFor(() => expect(root.textContent).toContain('Beach'))
  expect(root.textContent).toContain('Alex')
  expect(root.querySelectorAll('[data-action^="market-unpublish-"]')).toHaveLength(1)
  expect([...root.querySelectorAll('select option')].map(node => node.textContent)).toEqual(['My circuit'])
  root.remove()
})

it('downloads through the existing import flow and publishes signed personal tracks', async () => {
  const { root, cloud, importCopy } = setup()
  root.querySelector<HTMLButtonElement>('[data-action="market-publish"]')?.click()
  await vi.waitFor(() => expect(cloud.publishPublicTrack).toHaveBeenCalledWith('mine', 'signed track'))
  expect(serializeSharedTrack).toHaveBeenCalledWith(tracks[0], ghost)
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="market-list"]')?.disabled).toBe(false))
  root.querySelector<HTMLButtonElement>('[data-action="market-list"]')?.click()
  await vi.waitFor(() => expect(root.querySelector(`[data-action="market-download-${other.trackId}"]`)).not.toBeNull())
  root.querySelector<HTMLButtonElement>(`[data-action="market-download-${other.trackId}"]`)?.click()
  await vi.waitFor(() => expect(importCopy).toHaveBeenCalledWith('downloaded'))
  root.remove()
})

it('does not import after the account changes during download', async () => {
  const { root, cloud, importCopy } = setup()
  let finish!: (item: typeof other & { content: string }) => void
  cloud.downloadPublicTrack.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  root.querySelector<HTMLButtonElement>('[data-action="market-list"]')?.click()
  await vi.waitFor(() => expect(root.querySelector(`[data-action="market-download-${other.trackId}"]`)).not.toBeNull())
  root.querySelector<HTMLButtonElement>(`[data-action="market-download-${other.trackId}"]`)?.click()
  root.remove()
  finish({ ...other, content: 'downloaded' })
  await vi.waitFor(() => expect(root.textContent).toContain('cancelled'))
  expect(importCopy).not.toHaveBeenCalled()
})

it('requires a saved ghost and race-ready track before publishing', async () => {
  const noGhost = setup(() => undefined)
  noGhost.root.querySelector<HTMLButtonElement>('[data-action="market-publish"]')?.click()
  await vi.waitFor(() => expect(noGhost.root.textContent).toContain('Race this track'))
  expect(noGhost.cloud.publishPublicTrack).not.toHaveBeenCalled()
  noGhost.root.remove()
  const unfinished = setup(() => ghost, false)
  unfinished.root.querySelector<HTMLButtonElement>('[data-action="market-publish"]')?.click()
  await vi.waitFor(() => expect(unfinished.root.textContent).toContain('Close the circuit'))
  expect(unfinished.cloud.publishPublicTrack).not.toHaveBeenCalled()
  unfinished.root.remove()
})
