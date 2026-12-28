import { beforeEach, expect, it, vi } from 'vitest'
import { decodeStudioArtworkUsage } from '../../../../src/domain/contentStudio/catalogLifecycle.js'
import { readRacerArtworkUsage } from '../../src/admin/racerArtworkUsage.js'
import { hasReleasedRacer } from '../../src/admin/racerStore.js'
import { changeArtworkLifecycle, changeRigLifecycle, studioArtworkUsage, studioRigUsage } from '../../src/admin/studioArtworkLifecycle.js'
import { readStudio, setStudioArtworkLifecycle } from '../../src/admin/contentStudioStore.js'
import { readRacerRigMetadata, setRacerRigLifecycle } from '../../src/admin/racerRigStore.js'

const db = vi.hoisted(() => ({ racers: vi.fn(), cups: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: (_config: unknown, name: 'inbox' | 'cups') => ({
    items: { query: (spec: unknown, options: unknown) => ({ fetchAll: async () => ({ resources: name === 'cups' ? db.cups(spec) : db.racers(spec, options) }) }) },
  }),
}))
vi.mock('../../src/admin/racerStore.js', () => ({
  cupArtworkKind: 'racer-cup-artwork', racerCatalogPartition: 'admin-racers-v1', hasReleasedRacer: vi.fn(),
}))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ isManagedArtwork: () => true, readStudio: vi.fn(), setStudioArtworkLifecycle: vi.fn() }))
vi.mock('../../src/admin/racerRigStore.js', () => ({ readRacerRigMetadata: vi.fn(), setRacerRigLifecycle: vi.fn() }))

const ref = { id: 'nova-legendary', revision: 'a'.repeat(64) }
const racer = (revision: string, kind = 'racer') => ({
  kind, record: {
    definition: { id: 'nova', label: 'Nova', avatar: { starterId: 'starter:rebel' }, cards: { Common: { car: 'blue', rarity: 'Common' }, Legendary: ref } },
    revision: revision.repeat(64), state: 'published', updatedAt: 10,
  },
})
const uploadedRig = { key: `upload:${ref.id}@${ref.revision}`, sourceSha256: 'f'.repeat(64) }
const published = { ...uploadedRig, state: 'published' as const, revision: '1'.repeat(64), publishedRevision: '1'.repeat(64), updatedAt: 3 }
const card = {
  id: ref.id, kind: 'racer-card' as const, label: 'Nova', rarity: 'Legendary' as const, car: 'blue' as const,
  artwork: { type: 'upload' as const, dataUrl: 'data:image/png;base64,YQ==', width: 1, height: 1 },
}
const asset = { content: card, revision: ref.revision, state: 'draft' as const, updatedAt: 1 }

beforeEach(() => {
  vi.resetAllMocks()
  db.racers.mockReturnValue([])
  db.cups.mockReturnValue([])
  vi.mocked(readStudio).mockResolvedValue(asset)
  vi.mocked(readRacerRigMetadata).mockResolvedValue(published)
  vi.mocked(setStudioArtworkLifecycle).mockImplementation(async (_id, _revision, _action, assertUnused) => {
    await assertUnused(asset)
    return { ...asset, lifecycle: 'trashed' }
  })
  vi.mocked(setRacerRigLifecycle).mockImplementation(async (_source, _revision, _action, assertUnused) => {
    await assertUnused(published)
    return { ...published, lifecycle: 'trashed' }
  })
})

it('looks up exact rarity references and includes selected and historically released Cup variants', async () => {
  const original = racer('b')
  const selectedVariant = racer('c', 'racer-cup-artwork')
  const releasedVariant = racer('d', 'racer-cup-artwork')
  const unusedVariant = racer('e', 'racer-cup-artwork')
  db.racers.mockReturnValue([original, selectedVariant, releasedVariant, unusedVariant])
  db.cups.mockReturnValue([{ id: 'nova', revision: selectedVariant.record.revision, week: 20822 }])
  vi.mocked(hasReleasedRacer).mockImplementation(async value => value.revision === releasedVariant.record.revision)
  expect(await readRacerArtworkUsage(ref)).toEqual([
    { id: 'nova', label: 'Nova', revision: original.record.revision, state: 'published', cupWeeks: [] },
    { id: 'nova', label: 'Nova', revision: selectedVariant.record.revision, state: 'published', cupWeeks: [20822] },
    { id: 'nova', label: 'Nova', revision: releasedVariant.record.revision, state: 'published', cupWeeks: [] },
  ])
  expect(db.racers).toHaveBeenCalledWith({
    query: expect.stringContaining('c.record.definition.avatarVariants["Super Rare"].id = @id AND c.record.definition.avatarVariants["Super Rare"].revision = @revision'),
    parameters: expect.arrayContaining([{ name: '@id', value: ref.id }, { name: '@revision', value: ref.revision }]),
  }, { partitionKey: 'admin-racers-v1' })
})

it('protects referenced artwork and published rigs while allowing a verified unused upload to be trashed', async () => {
  db.racers.mockReturnValue([racer('b')])
  const usage = decodeStudioArtworkUsage(await studioArtworkUsage(ref.id, ref.revision))
  expect(usage).toMatchObject({ racerPublications: 1, rigPublications: 1, canTrash: false })
  await expect(changeArtworkLifecycle(ref.id, ref.revision, 'trash')).rejects.toMatchObject({ status: 409 })
  await expect(changeRigLifecycle(uploadedRig, published.revision, 'trash')).rejects.toMatchObject({ status: 409 })
  db.racers.mockReturnValue([])
  expect((await studioRigUsage(uploadedRig)).canTrash).toBe(true)
  expect(await changeArtworkLifecycle(ref.id, ref.revision, 'trash')).toEqual({ ...asset, lifecycle: 'trashed' })
  expect(await changeRigLifecycle(uploadedRig, published.revision, 'trash')).toEqual({ ...published, lifecycle: 'trashed' })
})
