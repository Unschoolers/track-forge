import { beforeEach, expect, it, vi } from 'vitest'
import { encodeWheelRig, type LayeredRigLayer, type LayeredRigManifest } from '../../../../src/presentation/racerMotion/layeredRigFormat.js'
import { createStoredZip } from '../../../../src/infrastructure/export/storedZip.js'
import { readStudio } from '../../src/admin/contentStudioStore.js'
import { hashRigBytes, MAX_RIG_BODY_CHARS, rigIdentity } from '../../src/admin/racerRigArchive.js'
import { hash, stable } from '../../src/admin/contentHash.js'
import { readRigRevision, writeRigRevision } from '../../src/admin/racerRigBlobStore.js'
import { publishRacerRig, publishRacerRigArchive, readPublishedRacerRig, readRacerRig, readRacerRigStatuses, saveRacerRig, setRacerRigLifecycle } from '../../src/admin/racerRigStore.js'

type Row = { id: string; userId: string; kind: string; _etag?: string; record?: { key?: string; sourceSha256?: string; revision: string; state: string; publishedRevision?: string } }
const db = vi.hoisted(() => ({
  rows: new Map<string, Row>(), etag: 0, reads: 0,
  statusQuery: vi.fn(), statusRows: undefined as Row[] | undefined,
  failKind: undefined as string | undefined,
  onReplace: undefined as ((row: Row) => Row) | undefined,
}))
const address = (partition: string, id: string) => `${partition}/${id}`
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ readStudio: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: (_config: unknown, name: string) => {
    expect(name).toBe('inbox')
    return {
      item: (id: string, partition: string) => ({
        read: async () => {
          db.reads++
          const row = db.rows.get(address(partition, id))
          if (!row) throw { code: 404 }
          return { resource: structuredClone(row) }
        },
        replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
          const key = address(partition, id)
          let current = db.rows.get(key)
          if (!current) throw { code: 404 }
          if (db.onReplace) {
            current = db.onReplace(current)
            db.onReplace = undefined
            db.rows.set(key, current)
          }
          if (current._etag !== options.accessCondition.condition) throw { code: 412 }
          db.rows.set(key, { ...structuredClone(row), _etag: String(++db.etag) })
        },
      }),
      items: {
        query: (spec: { query: string; parameters: Array<{ name: string; value: string | number }> }) => {
          db.statusQuery(spec)
          const keys = spec.parameters.filter(parameter => parameter.name.startsWith('@key')).map(parameter => parameter.value)
          expect(spec.query).toContain('SELECT TOP @limit')
          expect(spec.query).toContain('c.kind = @kind AND c.record.key IN')
          const rows = db.statusRows ?? [...db.rows.values()].filter(row => row.kind === 'racer-rig-head' &&
            row.id === 'head' && keys.includes(row.record?.key ?? ''))
          return { fetchAll: async () => ({ resources: structuredClone(rows) }) }
        },
        create: async (row: Row) => {
          const key = address(row.userId, row.id)
          if (db.failKind === row.kind) { db.failKind = undefined; throw new Error('Interrupted upload.') }
          if (db.rows.has(key)) throw { code: 409 }
          db.rows.set(key, { ...structuredClone(row), _etag: String(++db.etag) })
        },
      },
    }
  },
}))

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', 'base64')
const identity = { key: 'src/assets/avatars/s1-blue-legendary.webp', sourceSha256: hashRigBytes(PNG) }
const baseLayer: LayeredRigLayer = {
  id: 'base', image: 'layers/base.png', parent: null, width: 2, height: 1, x: 0, y: 0, pivot: { x: 1, y: 0.5 }, joints: [],
  mesh: { vertices: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]] }, animation: { idleDegrees: 1, tapDegrees: 2 },
}
function packageBytes(degrees = 1, source = identity) {
  const manifest: LayeredRigManifest = {
    format: 'wheeligans-wheelrig', version: 1, source: { key: source.key, sha256: source.sourceSha256, image: 'original.png', width: 2, height: 1 },
    layers: [{ ...baseLayer, animation: { idleDegrees: degrees, tapDegrees: 2 } }, { ...baseLayer, id: 'head', parent: 'base', image: 'layers/head.png' }],
  }
  return Buffer.from(encodeWheelRig({ manifest, files: ['original.png', 'layers/base.png', 'layers/head.png'].map(name => ({ name, bytes: PNG })) }))
}
const archive = (degrees = 1, source = identity) => packageBytes(degrees, source).toString('base64')
const rowCount = (kind: string) => [...db.rows.values()].filter(row => row.kind === kind).length
const currentHead = () => [...db.rows.values()].find(row => row.kind === 'racer-rig-head')
beforeEach(() => {
  db.rows.clear(); db.etag = 0; db.reads = 0; db.statusRows = undefined; db.failKind = undefined; db.onReplace = undefined; vi.clearAllMocks()
})

it('saves draft, restores exact canonical archive, publishes idempotently and preserves old publication on later edits', async () => {
  expect(await readRacerRig(identity)).toBeUndefined()
  const saved = await saveRacerRig(identity, archive(), null)
  expect(saved).toMatchObject({ ...identity, revision: hashRigBytes(packageBytes()), state: 'draft' })
  expect(await readRacerRig(identity)).toEqual({ ...saved, archive: archive() })
  expect(await saveRacerRig(identity, archive(), null)).toEqual(saved)
  // All three fixture image entries contain identical bytes: one image blob plus manifest.
  expect(rowCount('racer-rig-blob')).toBe(2)
  const published = await publishRacerRig(identity, saved.revision)
  expect(published).toMatchObject({ state: 'published', publishedRevision: saved.revision })
  expect(await publishRacerRig(identity, saved.revision)).toEqual(published)
  const newer = await saveRacerRig(identity, archive(2), saved.revision)
  expect(newer).toMatchObject({ state: 'draft', publishedRevision: saved.revision })
  expect(rowCount('racer-rig-blob')).toBe(3)
  expect(rowCount('racer-rig-revision')).toBe(2)
  expect(await readRigRevision(currentHead()?.userId ?? '', saved.revision)).toBe(archive())
  await expect(publishRacerRig(identity, saved.revision)).rejects.toMatchObject({ status: 409 })
  expect(await readRacerRig(identity)).toEqual({ ...newer, archive: archive(2) })
})

it('publishes new and edited archives directly with an exact revision and idempotent retries', async () => {
  const first = await publishRacerRigArchive(identity, archive(), null)
  expect(first).toMatchObject({ state: 'published', revision: hashRigBytes(packageBytes()), publishedRevision: hashRigBytes(packageBytes()) })
  expect(await readRacerRig(identity)).toEqual({ ...first, archive: archive() })
  expect(await publishRacerRigArchive(identity, archive(), null)).toEqual(first)
  await expect(publishRacerRigArchive(identity, archive(2), null)).rejects.toMatchObject({ status: 409 })
  expect(rowCount('racer-rig-revision')).toBe(1)
  const second = await publishRacerRigArchive(identity, archive(2), first.revision)
  expect(second).toMatchObject({ state: 'published', revision: hashRigBytes(packageBytes(2)), publishedRevision: hashRigBytes(packageBytes(2)) })
  expect(await readRacerRig(identity)).toEqual({ ...second, archive: archive(2) })
  expect(await readRigRevision(currentHead()?.userId ?? '', first.revision)).toBe(archive())
})

it('publishes a legacy database draft with the same archive revision', async () => {
  const draft = await saveRacerRig(identity, archive(), null)
  const published = await publishRacerRigArchive(identity, archive(), draft.revision)
  expect(published).toMatchObject({ state: 'published', revision: draft.revision, publishedRevision: draft.revision })
  expect(rowCount('racer-rig-revision')).toBe(1)
})

it('keeps archived public rigs readable and restores trashed private drafts with their exact archive', async () => {
  const published = await publishRacerRigArchive(identity, archive(), null)
  const checkUnused = vi.fn(async () => undefined)
  const archived = await setRacerRigLifecycle(identity, published.revision, 'archive', checkUnused)
  expect(archived).toEqual({ ...published, lifecycle: 'archived' })
  expect(checkUnused).not.toHaveBeenCalled()
  expect(await readPublishedRacerRig(identity)).toBe(archive())
  await expect(publishRacerRigArchive(identity, archive(2), published.revision)).rejects.toMatchObject({ status: 409 })
  await setRacerRigLifecycle(identity, published.revision, 'restore', checkUnused)
  const draftIdentity = { ...identity, key: 'src/assets/avatars/s1-red-legendary.webp' }
  const draftArchive = archive(1, draftIdentity)
  const draft = await saveRacerRig(draftIdentity, draftArchive, null)
  await expect(setRacerRigLifecycle(draftIdentity, published.revision, 'trash', checkUnused)).rejects.toMatchObject({ status: 409 })
  expect(await setRacerRigLifecycle(draftIdentity, draft.revision, 'trash', checkUnused)).toEqual({ ...draft, lifecycle: 'trashed' })
  expect(checkUnused).toHaveBeenCalledExactlyOnceWith(draft)
  expect(await readRacerRigStatuses([draftIdentity.key])).toEqual([{ ...draft, lifecycle: 'trashed' }])
  await expect(publishRacerRig(draftIdentity, draft.revision)).rejects.toMatchObject({ status: 409 })
  expect(await setRacerRigLifecycle(draftIdentity, draft.revision, 'restore', checkUnused)).toEqual(draft)
  expect(await readRacerRig(draftIdentity)).toEqual({ ...draft, archive: draftArchive })
})

it('retains the existing publication if a replacement archive write is interrupted', async () => {
  const first = await publishRacerRigArchive(identity, archive(), null)
  db.failKind = 'racer-rig-revision'
  await expect(publishRacerRigArchive(identity, archive(2), first.revision)).rejects.toThrow(/Interrupted/)
  expect(await readRacerRig(identity)).toEqual({ ...first, archive: archive() })
  const retried = await publishRacerRigArchive(identity, archive(2), first.revision)
  expect(await readRacerRig(identity)).toEqual({ ...retried, archive: archive(2) })
})

it('honors the head ETag when another tab publishes during upload', async () => {
  const first = await publishRacerRigArchive(identity, archive(), null)
  const race = await publishRacerRigArchive(identity, archive(2), first.revision)
  const restored = await publishRacerRigArchive(identity, archive(), race.revision)
  db.onReplace = current => ({ ...current, _etag: 'published-elsewhere', record: race })
  await expect(publishRacerRigArchive(identity, archive(3), restored.revision)).rejects.toMatchObject({ status: 409 })
  expect(await readRacerRig(identity)).toEqual({ ...race, archive: archive(2) })
})

it('rejects mismatched source keys and hashes, invalid archive bytes, and stale saves before writing', async () => {
  const saved = await saveRacerRig(identity, archive(), null)
  const count = db.rows.size
  await expect(saveRacerRig(identity, archive(2), null)).rejects.toMatchObject({ status: 409 })
  await expect(saveRacerRig({ ...identity, key: 'src/assets/avatars/s1-red-legendary.webp' }, archive(), null)).rejects.toMatchObject({ status: 400 })
  await expect(saveRacerRig({ ...identity, sourceSha256: 'a'.repeat(64) }, archive(), null)).rejects.toMatchObject({ status: 400 })
  await expect(saveRacerRig(identity, 'eA==!', saved.revision)).rejects.toMatchObject({ status: 400 })
  await expect(saveRacerRig(identity, 'a'.repeat(MAX_RIG_BODY_CHARS), saved.revision)).rejects.toMatchObject({ status: 413 })
  expect(db.rows.size).toBe(count)
  expect(await readRacerRig(identity)).toEqual({ ...saved, archive: archive() })
})

it('isolates different artwork hashes and accepts only gallery or uploaded source identities', async () => {
  await saveRacerRig(identity, archive(), null)
  expect(await readRacerRig({ ...identity, sourceSha256: 'b'.repeat(64) })).toBeUndefined()
  expect(await readRacerRig({ ...identity, key: 'src/assets/avatars/s1-red-legendary.webp' })).toBeUndefined()
  expect(() => rigIdentity('src/assets/not-a-racer.png', identity.sourceSha256)).toThrow(/identity/)
  expect(rigIdentity(identity.key, identity.sourceSha256)).toEqual(identity)
})

it('checks exact uploaded racer-card revision bytes before writing', async () => {
  const revision = 'a'.repeat(64)
  const source = { ...identity, key: `upload:custom@${revision}` }
  vi.mocked(readStudio).mockResolvedValue({
    revision, state: 'draft', updatedAt: 1,
    content: { id: 'custom', kind: 'racer-card', label: 'Custom', rarity: 'Legendary', car: 'blue', artwork: { type: 'upload', width: 2, height: 1, dataUrl: 'data:image/png;base64,eA==' } },
  })
  await expect(saveRacerRig(source, archive(1, source), null)).rejects.toMatchObject({ status: 400 })
  expect(readStudio).toHaveBeenCalledWith('custom', revision)
  expect(db.rows.size).toBe(0)
  vi.mocked(readStudio).mockResolvedValue({
    revision, state: 'draft', updatedAt: 1,
    content: { id: 'custom', kind: 'racer-card', label: 'Custom', rarity: 'Legendary', car: 'blue', artwork: { type: 'upload', width: 2, height: 1, dataUrl: `data:image/png;base64,${PNG.toString('base64')}` } },
  })
  expect((await saveRacerRig(source, archive(1, source), null)).state).toBe('draft')
})

it('keeps an archived artwork rig readable by its published revision and blocks new edits', async () => {
  const revision = 'a'.repeat(64)
  const source = { ...identity, key: `upload:custom@${revision}` }
  const asset = {
    revision, state: 'draft', updatedAt: 1,
    content: { id: 'custom', kind: 'racer-card', label: 'Custom', rarity: 'Legendary', car: 'blue', artwork: { type: 'upload', width: 2, height: 1, dataUrl: `data:image/png;base64,${PNG.toString('base64')}` } },
  } as const
  vi.mocked(readStudio).mockResolvedValue(asset)
  const savedArchive = archive(1, source)
  const published = await publishRacerRigArchive(source, savedArchive, null)
  vi.mocked(readStudio).mockResolvedValue({ ...asset, lifecycle: 'archived' })
  expect(await readRacerRig(source)).toEqual({ ...published, archive: savedArchive, artworkLifecycle: 'archived' })
  expect(await readPublishedRacerRig(source)).toBe(savedArchive)
  await expect(publishRacerRigArchive(source, archive(2, source), published.revision)).rejects.toMatchObject({ status: 409 })
})

it('does not expose interrupted revisions and safely retries immutable orphan chunks', async () => {
  db.failKind = 'racer-rig-blob'
  await expect(saveRacerRig(identity, archive(), null)).rejects.toThrow(/Interrupted/)
  expect(rowCount('racer-rig-chunk')).toBe(1)
  expect(await readRacerRig(identity)).toBeUndefined()
  const recovered = await saveRacerRig(identity, archive(), null)
  expect(await readRacerRig(identity)).toEqual({ ...recovered, archive: archive() })
  expect(rowCount('racer-rig-chunk')).toBe(2)
})

it('keeps a concurrent publication intact when a stale tab tries to save', async () => {
  const saved = await saveRacerRig(identity, archive(), null)
  db.onReplace = current => ({ ...current, _etag: 'published-elsewhere', record: { ...current.record, revision: saved.revision, state: 'published', publishedRevision: saved.revision } })
  await expect(saveRacerRig(identity, archive(3), saved.revision)).rejects.toMatchObject({ status: 409 })
  expect(await readRacerRig(identity)).toMatchObject({ state: 'published', publishedRevision: saved.revision, archive: archive() })
  const retried = await saveRacerRig(identity, archive(3), saved.revision)
  expect(retried).toMatchObject({ state: 'draft', publishedRevision: saved.revision })
})

it('splits large immutable blobs into bounded documents and restores the exact archive', async () => {
  const entries = [{ name: 'layers/base.png', bytes: Buffer.alloc(1_100_000, 7) }]
  const bytes = createStoredZip(entries)
  const revision = hashRigBytes(bytes)
  await writeRigRevision('admin-racer-rigs-v1-test', revision, entries)
  expect(rowCount('racer-rig-chunk')).toBe(2)
  expect([...db.rows.values()].every(row => Buffer.byteLength(JSON.stringify(row)) < 1_800_000)).toBe(true)
  expect(await readRigRevision('admin-racer-rigs-v1-test', revision)).toBe(Buffer.from(bytes).toString('base64'))
})

it('serves only the published archive, never an initial or subsequent draft', async () => {
  expect(await readPublishedRacerRig(identity)).toBeUndefined()
  const draft = await saveRacerRig(identity, archive(), null)
  expect(await readPublishedRacerRig(identity)).toBeUndefined()
  await publishRacerRig(identity, draft.revision)
  expect(await readPublishedRacerRig(identity)).toBe(archive())
  const updated = await saveRacerRig(identity, archive(2), draft.revision)
  expect(await readPublishedRacerRig(identity)).toBe(archive())
  expect(await readPublishedRacerRig({ ...identity, sourceSha256: 'a'.repeat(64) })).toBeUndefined()
  await publishRacerRig(identity, updated.revision)
  expect(await readPublishedRacerRig(identity)).toBe(archive(2))
})


it('lists requested rig heads only, including draft, published, and preserved published revisions without reading archives', async () => {
  const original = await publishRacerRigArchive(identity, archive(), null)
  const newer = await saveRacerRig(identity, archive(2), original.revision)
  const red = { ...identity, key: 'src/assets/avatars/s1-red-legendary.webp' }
  const publishedRed = await publishRacerRigArchive(red, archive(1, red), null)
  const green = { ...identity, key: 'src/assets/avatars/s1-green-legendary.webp' }
  const initialDraft = await saveRacerRig(green, archive(1, green), null)
  const unrelated = { ...identity, key: 'src/assets/avatars/s1-yellow-legendary.webp' }
  await publishRacerRigArchive(unrelated, archive(1, unrelated), null)
  const historical = { ...original, sourceSha256: 'a'.repeat(64) }
  const head = currentHead()
  if (!head) throw new Error('Missing head fixture.')
  const historicalPartition = `admin-racer-rigs-v1-${hash(stable([historical.key, historical.sourceSha256]))}`
  // A prior artwork version can retain a published pointer even when its source hash changes.
  db.rows.set(address(historicalPartition, 'head'), { ...head, userId: historicalPartition, record: historical })
  const before = db.rows.size
  db.reads = 0
  const records = await readRacerRigStatuses([identity.key, red.key, green.key])
  expect(records).toHaveLength(4)
  expect(records).toEqual(expect.arrayContaining([newer, publishedRed, initialDraft, historical]))
  expect(newer).toMatchObject({ state: 'draft', publishedRevision: original.revision })
  expect(initialDraft.publishedRevision).toBeUndefined()
  expect(records.every(record => !('archive' in record))).toBe(true)
  expect(db.reads).toBe(0)
  expect(db.rows.size).toBe(before)
  expect(db.statusQuery).toHaveBeenCalledTimes(1)
  expect(readStudio).not.toHaveBeenCalled()
})

it('rejects invalid, empty, duplicate and oversized status key lists before querying', async () => {
  for (const keys of [undefined, [], [identity.key, identity.key], [null], ['src/assets/not-a-racer.png'],
    Array.from({ length: 65 }, (_, index) => `upload:custom-${index}@${'a'.repeat(64)}`)]) {
    await expect(readRacerRigStatuses(keys)).rejects.toMatchObject({ status: 400 })
  }
  expect(db.statusQuery).not.toHaveBeenCalled()
  expect(await readRacerRigStatuses([identity.key])).toEqual([])
})

it('fails closed on unrelated, malformed, duplicate and overflowing query results', async () => {
  await publishRacerRigArchive(identity, archive(), null)
  const head = currentHead()
  if (!head) throw new Error('Missing head fixture.')
  db.statusRows = [head]
  await expect(readRacerRigStatuses(['src/assets/avatars/s1-red-legendary.webp'])).rejects.toThrow(/Invalid rig status head/)
  db.statusRows = [{ ...head, userId: 'wrong-partition' }]
  await expect(readRacerRigStatuses([identity.key])).rejects.toThrow(/Invalid rig head/)
  db.statusRows = [head, head]
  await expect(readRacerRigStatuses([identity.key])).rejects.toThrow(/Duplicate rig status head/)
  db.statusRows = Array.from({ length: 257 }, () => head)
  await expect(readRacerRigStatuses([identity.key])).rejects.toThrow(/Too many rig status records/)
})
