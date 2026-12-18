import { beforeEach, expect, it, vi } from 'vitest'
import { racerRef } from '../../../../src/domain/contentStudio/racers.js'
import { publishRacer, releaseRacer, releasedArtwork, requirePublishedRacer, saveRacer } from '../../src/admin/racerStore.js'
import { readStudio } from '../../src/admin/contentStudioStore.js'
const db = vi.hoisted(() => new Map<string, Record<string, unknown>>())
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ readStudio: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({
  item: (id: string) => ({ read: async () => { const row = db.get(id); if (!row) throw { code: 404 }; return { resource: structuredClone(row) } }, replace: async (row: Record<string, unknown>) => { db.set(id, { ...row, _etag: 'next' }) } }),
  items: { create: async (row: Record<string, unknown>) => { const id = row.id as string; if (db.has(id)) throw { code: 409 }; db.set(id, { ...row, _etag: 'initial' }) } },
}) }))
const ref = { id: 'art', revision: 'a'.repeat(64) }
const definition = { id: 'racer-one', label: 'Racer One', avatar: { car: 'yellow', rarity: 'Common' }, cards: { Common: ref } }
const image = 'data:image/png;base64,YWJj'
beforeEach(() => { db.clear(); vi.resetAllMocks(); vi.mocked(readStudio).mockResolvedValue({ content: { id: 'art', kind: 'racer-card', label: 'Art', rarity: 'Common', car: 'yellow', artwork: { type: 'upload', dataUrl: image, width: 1, height: 1 } }, state: 'draft', revision: ref.revision, updatedAt: 1 }) })
it('requires publication and a release marker and falls back to Common', async () => {
  const draft = await saveRacer(definition)
  await expect(requirePublishedRacer(racerRef(draft))).rejects.toMatchObject({ status: 400 })
  await expect(releasedArtwork(draft.definition.id, draft.revision, 'common')).rejects.toMatchObject({ status: 404 })
  const published = await publishRacer(draft.definition.id, draft.revision)
  expect(await publishRacer(draft.definition.id, draft.revision)).toEqual(published)
  await expect(requirePublishedRacer({ ...racerRef(published), label: 'Other' })).rejects.toMatchObject({ status: 400 })
  await releaseRacer(racerRef(published)); await releaseRacer(racerRef(published))
  expect(await releasedArtwork(draft.definition.id, draft.revision, 'legendary')).toBe(image)
  await expect(releasedArtwork(draft.definition.id, draft.revision, 'constructor')).rejects.toMatchObject({ status: 404 })
})
it('requires Common to publish and rejects wrong asset kinds', async () => {
  const draft = await saveRacer({ ...definition, cards: {} })
  await expect(publishRacer(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 400 })
  vi.mocked(readStudio).mockResolvedValueOnce({ content: { id: 'art', kind: 'avatar', label: 'Art', rarity: 'Common', car: 'yellow', artwork: { type: 'upload', dataUrl: image, width: 1, height: 1 } }, state: 'draft', revision: ref.revision, updatedAt: 1 })
  await expect(saveRacer(definition)).rejects.toMatchObject({ status: 400 })
})

it('validates variant uploads and serves only released uploaded variants', async () => {
  const avatarRef = { id: 'portrait', revision: 'b'.repeat(64) }
  vi.mocked(readStudio).mockImplementation(async id => ({ content: { id: String(id), kind: 'avatar', label: 'Art', rarity: 'Rare', car: 'yellow', artwork: { type: 'upload', dataUrl: image, width: 1, height: 1 } }, state: 'draft', revision: avatarRef.revision, updatedAt: 1 }))
  const draft = await saveRacer({ ...definition, cards: { Common: { car: 'yellow', rarity: 'Common' } }, avatarVariants: { Legendary: avatarRef } })
  expect(readStudio).toHaveBeenCalledTimes(1)
  await expect(releasedArtwork(draft.definition.id, draft.revision, 'avatar-legendary')).rejects.toMatchObject({ status: 404 })
  const published = await publishRacer(draft.definition.id, draft.revision)
  await releaseRacer(racerRef(published))
  expect(await releasedArtwork(draft.definition.id, draft.revision, 'avatar-legendary')).toBe(image)
  await expect(releasedArtwork(draft.definition.id, draft.revision, 'legendary')).rejects.toMatchObject({ status: 404 })
  await expect(releasedArtwork(draft.definition.id, draft.revision, 'avatar-rare')).rejects.toMatchObject({ status: 404 })
  await expect(requirePublishedRacer({ ...racerRef(published), bundledCards: {} })).rejects.toMatchObject({ status: 400 })
})
