// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { listLayeredRigDraftKeys } from '@/infrastructure/storage/layeredRigDraftStore'
import { rigArtworkSha256 } from '@/ui/admin/contentStudio/racerLayeredRigAssets'
import { createRigArtworkPicker } from '@/ui/admin/contentStudio/racerRigArtworkPicker'
import { loadRigGalleryStatuses, rigGalleryStatus } from '@/ui/admin/contentStudio/racerRigGalleryStatus'
import type { RacerRigCloudMetadata } from '@/ui/admin/contentStudio/racerRigCloudClient'
import type { RigArtworkOption } from '@/ui/admin/contentStudio/racerRigSources'

vi.mock('@/infrastructure/storage/layeredRigDraftStore', () => ({ listLayeredRigDraftKeys: vi.fn() }))
vi.mock('@/ui/admin/contentStudio/racerLayeredRigAssets', () => ({ rigArtworkSha256: vi.fn() }))

const sha = 'a'.repeat(64)
const revision = 'b'.repeat(64)
function option(key: string, label: string): RigArtworkOption {
  const url = 'https://example.com/art.webp'
  return { key, label, group: 'Racers', detail: label, rarity: 'Legendary', thumbnail: url, load: vi.fn(async () => ({ key, label, url })) }
}
const champion = option(`upload:racer-card:champion@${revision}`, 'Champion')
const precision = option(`upload:racer-card:precision@${revision}`, 'Precision')
const bundled = option('src/assets/avatars/s1-blue-legendary.webp', 'Blue')
const options = [champion, precision, bundled]
const published = (key: string, sourceSha256 = sha): RacerRigCloudMetadata => ({
  key, sourceSha256, revision, publishedRevision: revision, state: 'published', updatedAt: 1,
})
const draft = (key: string): RacerRigCloudMetadata => ({
  key, sourceSha256: sha, revision: 'c'.repeat(64), state: 'draft', updatedAt: 2,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(listLayeredRigDraftKeys).mockResolvedValue([])
  vi.mocked(rigArtworkSha256).mockResolvedValue(sha)
})
afterEach(() => { document.body.replaceChildren() })

it('distinguishes published, local and missing exact artwork revisions without downloading custom artwork', async () => {
  const client = { status: vi.fn(async () => [published(champion.key), published(bundled.key, 'd'.repeat(64))]) }
  vi.mocked(listLayeredRigDraftKeys).mockResolvedValue([precision.key])
  const statuses = await loadRigGalleryStatuses(client, options)
  expect(client.status).toHaveBeenCalledExactlyOnceWith(options.map(item => item.key))
  expect([...statuses.values()]).toEqual(['published', 'local', 'none'])
  expect(champion.load).not.toHaveBeenCalled()
  expect(precision.load).not.toHaveBeenCalled()
  expect(bundled.load).toHaveBeenCalledOnce()
})

it('preserves prior publication when a newer local or database draft exists', () => {
  expect(rigGalleryStatus(published(champion.key), true)).toBe('published-local')
  const prior = { ...draft(champion.key), publishedRevision: revision }
  expect(rigGalleryStatus(prior, false)).toBe('published-database')
  expect(rigGalleryStatus(draft(champion.key), false)).toBe('database')
  expect(rigGalleryStatus(undefined, false)).toBe('none')
})

it('shows unknown rather than falsely reporting no publication after a failed status check', async () => {
  vi.mocked(listLayeredRigDraftKeys).mockResolvedValue([champion.key])
  const client = { status: vi.fn(async () => { throw new Error('Offline') }) }
  const statuses = await loadRigGalleryStatuses(client, options)
  expect([...statuses.values()]).toEqual(['local-unknown', 'unknown', 'unknown'])
  vi.mocked(listLayeredRigDraftKeys).mockRejectedValue(new Error('Storage unavailable'))
  expect(rigGalleryStatus(undefined, undefined)).toBe('unknown')
  expect([...await loadRigGalleryStatuses({ status: async () => [] }, options)].map(([, state]) => state)).toEqual(['unknown', 'unknown', 'unknown'])
})

it('shows text in each tile and the selected header and updates without replacing focused artwork', () => {
  const picker = createRigArtworkPicker(vi.fn(), vi.fn())
  document.body.append(picker.root)
  picker.populate(options, champion.key)
  picker.setOpen(true)
  const tile = picker.root.querySelector<HTMLButtonElement>('[data-artwork-key]')
  if (!tile) throw new Error('Missing tile')
  tile.focus()
  picker.setStatuses(new Map([[champion.key, 'published-local'], [precision.key, 'local'], [bundled.key, 'none']]))
  const summary = picker.root.querySelector('.racer-rig-artwork-summary')
  expect(summary?.textContent).toContain('Published + local draft')
  expect(tile.textContent).toContain('Published + local draft')
  expect(tile.getAttribute('aria-label')).toContain('Published + local draft')
  expect(document.activeElement).toBe(tile)
  expect(picker.root.querySelectorAll('[data-rig-status=local]')).toHaveLength(1)
  expect(picker.root.querySelectorAll('[data-rig-status=none]')).toHaveLength(1)
  picker.setStatuses(new Map([[champion.key, 'published']]))
  expect(summary?.textContent).toContain('Published')
  expect(summary?.textContent).not.toContain('local draft')
})
