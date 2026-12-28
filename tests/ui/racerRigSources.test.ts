import { expect, it, vi } from 'vitest'
import type { StudioRecord, StudioSummary } from '@/domain/contentStudio/catalog'
import type { AssetRef, RacerRecord } from '@/domain/contentStudio/racers'
import { racerArtwork } from '@/presentation/racerArtwork'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import { racerRigs } from '@/presentation/racerMotion/rig'
import { bundledRigArtwork, rigArtworkIdentifiers, savedRigArtwork } from '@/ui/admin/contentStudio/racerRigSources'

const art = { type: 'upload', dataUrl: 'data:image/png;base64,example', width: 2, height: 1 } as const
const thumbnail = { dataUrl: 'data:image/png;base64,thumbnail', width: 2, height: 1 }
const summary = {
  id: 'racer-card:precision', revision: 'a'.repeat(64), label: 'Precision Racer',
  rarity: 'Legendary', car: 'blue', kind: 'racer-card', state: 'draft', updatedAt: 1, thumbnail,
} satisfies StudioSummary
const makeRecord = (item: StudioSummary): StudioRecord => ({
  revision: item.revision, state: item.state, updatedAt: item.updatedAt,
  content: { id: item.id, label: item.label, rarity: item.rarity, car: item.car, kind: item.kind, artwork: art },
})

it('lists the original sixteen full-size bundled poses with matching fitted profile keys', async () => {
  const options = bundledRigArtwork()
  expect(options).toHaveLength(16)
  expect(new Set(options.map(item => item.key)).size).toBe(16)
  expect(options.every(item => Boolean(item.group) && Boolean(item.detail))).toBe(true)
  expect(options.filter(item => item.rarity === 'Legendary')).toHaveLength(8)
  const resolved = await Promise.all(options.map(item => item.load()))
  expect(options.map(item => item.thumbnail)).toEqual(resolved.map(item => item.url))
  for (const key of Object.keys(racerRigs)) expect(resolved.some(item => item.key === key)).toBe(true)
  expect(resolved.find(item => item.key === 'src/assets/avatars/s1-yellow-legendary.webp')?.url).toBe(racerArtwork('yellow', 'Legendary'))
  expect(resolved.find(item => item.key === 'src/assets/seasonal/winter-legends-2026/cards/legendary/blue.webp')?.url).toBe(winterCardArtwork('blue', 'Legendary'))
})

it('retains independent saved revisions, lazily loading only the selected exact artwork', async () => {
  const { thumbnail: _thumbnail, ...withoutThumbnail } = summary
  const older = { ...withoutThumbnail, revision: 'b'.repeat(64), state: 'published', publishedAt: 1 } satisfies StudioSummary
  const client = {
    listAssets: vi.fn(async () => [summary, older, summary]),
    listRacers: vi.fn(async () => []),
    readAsset: vi.fn(async () => makeRecord(older)),
  }
  const options = await savedRigArtwork(client)
  expect(client.listAssets).toHaveBeenCalledWith('racer-card')
  expect(options).toHaveLength(2)
  expect(options.find(item => item.key.endsWith(summary.revision))).toMatchObject({ thumbnail: thumbnail.dataUrl, rarity: 'Legendary', group: expect.any(String), detail: expect.any(String) })
  expect(options.find(item => item.key.endsWith(older.revision))?.thumbnail).toBeUndefined()
  expect(client.readAsset).not.toHaveBeenCalled()
  const choice = options.find(item => item.key.endsWith(older.revision))
  expect(await choice?.load()).toMatchObject({ key: `upload:${older.id}@${older.revision}`, url: art.dataUrl })
  expect(client.readAsset).toHaveBeenCalledExactlyOnceWith({ id: older.id, revision: older.revision })
})

it('rejects substituted or mismatched artwork', async () => {
  const client = {
    listAssets: vi.fn(async () => [summary]),
    listRacers: vi.fn(async () => []),
    readAsset: vi.fn(async () => makeRecord({ ...summary, revision: 'b'.repeat(64) })),
  }
  const [choice] = await savedRigArtwork(client)
  if (!choice) throw new Error('Missing artwork choice')
  await expect(choice.load()).rejects.toThrow('Selected racer artwork is unavailable.')
})

function linkedRacer(id: string, ref: AssetRef): RacerRecord {
  return { definition: { id, label: id, avatar: { starterId: 'starter:rebel' }, cards: { Legendary: ref } },
    revision: 'c'.repeat(64), state: 'draft', updatedAt: 1 }
}

it('resolves all unique racer IDs by exact artwork identity without inferring links from names or revisions', async () => {
  const ref = { id: summary.id, revision: summary.revision }
  const older = { ...summary, revision: 'b'.repeat(64) }
  const client = {
    listAssets: vi.fn(async () => [summary, older]),
    listRacers: vi.fn(async () => [
      linkedRacer('speed', ref),
      linkedRacer('sprint', ref),
      linkedRacer('speed', ref),
      linkedRacer('same-revision', { ...ref, id: 'different' }),
    ]),
    readAsset: vi.fn(async () => makeRecord(summary)),
  }
  const [current, previous] = await savedRigArtwork(client)
  expect(rigArtworkIdentifiers(current)).toEqual(['Art ID aaaaaaaa', 'Racer ID speed', 'Racer ID sprint'])
  expect(rigArtworkIdentifiers(previous)).toEqual(['Art ID bbbbbbbb', 'No racer linked'])
  expect(client.readAsset).not.toHaveBeenCalled()
})

it('shows Art ID when racer links are unavailable', async () => {
  const client = {
    listAssets: vi.fn(async () => [summary]),
    listRacers: vi.fn(async () => { throw new Error('Offline') }),
    readAsset: vi.fn(async () => makeRecord(summary)),
  }
  const [option] = await savedRigArtwork(client)
  expect(rigArtworkIdentifiers(option)).toEqual(['Art ID aaaaaaaa', 'Racer IDs unavailable'])
})
