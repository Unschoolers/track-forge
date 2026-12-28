import { beforeEach, expect, it, vi } from 'vitest'
import { publishedRacerScenes, racerRef } from '../../../../src/domain/contentStudio/racers.js'
import { deleteRacer, readRacer, publishRacer, releaseRacer, releasedArtwork, releasedLegendaryArtwork, releasedScenes, requirePublishedRacer, saveRacer,
  publishedCupRacerArtwork, saveCupLegendaryArtwork } from '../../src/admin/racerStore.js'
import { readStudio } from '../../src/admin/contentStudioStore.js'
import type { StudioRecord } from '../../../../src/domain/contentStudio/catalog.js'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
const db = vi.hoisted(() => new Map<string, Record<string, unknown>>())
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ readStudio: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({
  item: (id: string) => ({ read: async () => { const row = db.get(id); if (!row) throw { code: 404 }; return { resource: structuredClone(row) } }, replace: async (row: Record<string, unknown>) => { db.set(id, { ...row, _etag: 'next' }) }, delete: async (options: { accessCondition: { condition: string } }) => { const current = db.get(id); if (!current) throw { code: 404 }; if (current._etag !== options.accessCondition.condition) throw { code: 412 }; db.delete(id) } }),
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
  const artwork = async (id: unknown) => ({ content: { id: String(id), kind: 'avatar', label: 'Art', rarity: 'Rare', car: 'yellow', artwork: { type: 'upload', dataUrl: image, width: 1, height: 1 } }, state: 'draft', revision: avatarRef.revision, updatedAt: 1 } as const)
  vi.mocked(readStudio).mockImplementation(artwork)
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

it('deletes drafts only, preserving published revisions and shared artwork', async () => {
  const draft = await saveRacer(definition)
  const another = await saveRacer({ ...definition, label: 'Another' })
  const published = await publishRacer(another.definition.id, another.revision)
  await expect(deleteRacer(published.definition.id, published.revision)).rejects.toMatchObject({ status: 409 })
  await deleteRacer(draft.definition.id, draft.revision)
  await expect(readRacer(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 404 })
  expect(await readRacer(published.definition.id, published.revision)).toEqual(published)
})
it('does not delete a draft concurrently published after its read', async () => {
  const draft = await saveRacer(definition)
  const oldGet = db.get.bind(db)
  let reads = 0
  const spy = vi.spyOn(db, 'get').mockImplementation(key => {
    const current = oldGet(key)
    if (++reads === 2 && current) { current._etag = 'published'; current.record = { ...draft, state: 'published' } }
    return current
  })
  await expect(deleteRacer(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 409 })
  spy.mockRestore()
  expect((await readRacer(draft.definition.id, draft.revision)).state).toBe('published')
})

it('validates published background uploads on save and publish and gates scenes on release', async () => {
  const background = { id: 'winter-room', revision: 'b'.repeat(64) }
  const input = { ...definition, cards: { Common: { car: 'yellow', rarity: 'Common' } },
    scenes: { Common: { background, framing: { x: 0.1, y: 0, scale: 1.2 } } } }
  const asset = { content: { id: background.id, kind: 'card-background', label: 'Room', rarity: 'Common',
    artwork: { type: 'upload', dataUrl: image, width: 1, height: 1 } }, state: 'published',
    revision: background.revision, updatedAt: 1 } as const
  vi.mocked(readStudio).mockResolvedValue({ ...asset, state: 'draft' })
  await expect(saveRacer(input)).rejects.toMatchObject({ status: 404 })
  vi.mocked(readStudio).mockResolvedValue({ ...asset, content: { ...asset.content, kind: 'avatar' } })
  await expect(saveRacer(input)).rejects.toMatchObject({ status: 404 })
  vi.mocked(readStudio).mockResolvedValue(asset)
  const draft = await saveRacer(input)
  vi.mocked(readStudio).mockResolvedValue({ ...asset, state: 'draft' })
  await expect(publishRacer(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 404 })
  vi.mocked(readStudio).mockResolvedValue(asset)
  const published = await publishRacer(draft.definition.id, draft.revision)
  await expect(releasedScenes(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 404 })
  await releaseRacer(racerRef(published))
  expect(await releasedScenes(draft.definition.id, draft.revision)).toEqual({ Common: input.scenes.Common, Rare: input.scenes.Common, 'Super Rare': input.scenes.Common, Legendary: input.scenes.Common })
})

it('serves empty scenes for a released legacy racer', async () => {
  const draft = await saveRacer(definition)
  const published = await publishRacer(draft.definition.id, draft.revision)
  await releaseRacer(racerRef(published))
  expect(await releasedScenes(draft.definition.id, draft.revision)).toEqual({})
})

it('resolves the exact Legendary upload only after the existing racer release gate', async () => {
  const legendary = { id: 'legendary-art', revision: 'b'.repeat(64) }
  const draft = await saveRacer({ ...definition, cards: { ...definition.cards, Legendary: legendary } })
  await expect(releasedLegendaryArtwork(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 404 })
  const published = await publishRacer(draft.definition.id, draft.revision)
  await expect(releasedLegendaryArtwork(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 404 })
  await releaseRacer(racerRef(published))
  expect(await releasedLegendaryArtwork(draft.definition.id, draft.revision)).toEqual({ ref: legendary, dataUrl: image })
  expect(readStudio).toHaveBeenLastCalledWith(legendary.id, legendary.revision)
})

it('does not return a Common fallback or bundled artwork as a Legendary upload', async () => {
  const draft = await saveRacer(definition)
  const published = await publishRacer(draft.definition.id, draft.revision)
  await releaseRacer(racerRef(published))
  await expect(releasedLegendaryArtwork(draft.definition.id, draft.revision)).rejects.toMatchObject({ status: 404 })
  const bundledDraft = await saveRacer({ ...definition, cards: { ...definition.cards, Legendary: { car: 'blue', rarity: 'Legendary' } } })
  const bundled = await publishRacer(bundledDraft.definition.id, bundledDraft.revision)
  await releaseRacer(racerRef(bundled))
  await expect(releasedLegendaryArtwork(bundledDraft.definition.id, bundledDraft.revision)).rejects.toMatchObject({ status: 404 })
})

const santa = { id: 'blue-santa', revision: 'b'.repeat(64) }
const santaImage = 'data:image/png;base64,ZGVm'
function santaAsset(patch: Partial<StudioRecord> = {}): StudioRecord {
  return { content: { id: santa.id, kind: 'racer-card', label: 'Blue Santa', rarity: 'Legendary', car: 'yellow',
    artwork: { type: 'upload', dataUrl: santaImage, width: 1, height: 1 } }, state: 'draft', revision: santa.revision, updatedAt: 1, ...patch }
}

it('pins only an exact Legendary upload linked to the same racer and preserves all other resolved artwork and scenes', async () => {
  const input = { ...definition, cards: { ...definition.cards, Rare: { car: 'yellow', rarity: 'Common' } },
    avatarVariants: { Legendary: { car: 'yellow', rarity: 'Legendary' } },
    scenes: { Common: { background: 'circuit', framing: { x: 0.1, y: 0, scale: 1.2 } } } }
  const draft = await saveRacer(input)
  const original = await publishRacer(draft.definition.id, draft.revision)
  vi.mocked(readStudio).mockResolvedValueOnce(santaAsset()).mockResolvedValueOnce(santaAsset()).mockResolvedValueOnce(santaAsset())
  const source = await saveRacer({ ...definition, label: 'Draft alternate', cards: { ...definition.cards, Legendary: santa } })
  const updated = await saveCupLegendaryArtwork(WEEKLY_CUP_START, racerRef(original), santa, source.revision)
  const variant = await requirePublishedRacer(updated)
  expect(variant.definition).toMatchObject({ ...input, cards: { ...input.cards, Legendary: santa } })
  expect(publishedRacerScenes(variant.definition)).toEqual(publishedRacerScenes(original.definition))
  expect(await readRacer(original.definition.id, original.revision)).toEqual(original)
  expect(await readRacer(source.definition.id, source.revision)).toEqual(source)
  expect([...db.values()].filter(row => row.kind === 'racer')).toHaveLength(2)
  await expect(releasedArtwork(updated.id, updated.revision, 'legendary')).rejects.toMatchObject({ status: 404 })
  vi.mocked(readStudio).mockResolvedValueOnce(santaAsset())
  expect(await publishedCupRacerArtwork(updated, 'legendary')).toBe(santaImage)
  await releaseRacer(updated)
  vi.mocked(readStudio).mockResolvedValueOnce(santaAsset())
  expect(await releasedArtwork(updated.id, updated.revision, 'legendary')).toBe(santaImage)
})

it('rejects another racer’s art, mismatched rarity and inactive assets', async () => {
  const draft = await saveRacer(definition)
  const original = await publishRacer(draft.definition.id, draft.revision)
  const base = racerRef(original)
  await expect(saveCupLegendaryArtwork(WEEKLY_CUP_START, base, santa)).rejects.toMatchObject({ status: 400 })
  const canonical = { ...santa, id: `racer-card:${base.id}-legendary` }
  await expect(saveCupLegendaryArtwork(WEEKLY_CUP_START, base, canonical)).rejects.toMatchObject({ status: 400 })
  for (const lifecycle of ['archived', 'trashed'] as const) {
    vi.mocked(readStudio).mockResolvedValueOnce(santaAsset({ lifecycle }))
    await expect(saveCupLegendaryArtwork(WEEKLY_CUP_START, base, canonical)).rejects.toMatchObject({ status: 409 })
  }
})
