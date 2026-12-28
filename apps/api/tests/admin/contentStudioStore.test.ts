import { beforeEach, expect, it, vi } from 'vitest'
import { bundledStudioSkins } from '../../../../src/domain/contentStudio/catalog.js'
import { deleteStudio, listStudio, publishStudio, readStudio, saveStudio, setStudioArtworkLifecycle } from '../../src/admin/contentStudioStore.js'

type Row = { id: string; _etag?: string; record: { content: { label: string }; state: string } }
const db = vi.hoisted(() => ({ rows: new Map<string, Row>(), race: false, retryRead: false, ambiguousCreate: false, writes: 0, query: undefined as unknown, queryOptions: undefined as unknown }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({
  item: (id: string) => ({
    read: async () => { if (db.retryRead) { db.retryRead = false; throw { code: 429, retryAfterInMs: 0 } } const row = db.rows.get(id); if (!row) throw { code: 404 }; return { resource: structuredClone(row) } },
    replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
      db.writes++
      const previous = db.rows.get(id)
      if (db.race) { db.race = false; db.rows.set(id, { ...row, _etag: 'race' }); throw { code: 412 } }
      if (previous?._etag !== options.accessCondition.condition) throw { code: 412 }
      db.rows.set(id, { ...row, _etag: 'next' })
    },
  }),
  items: { query: (query: unknown, options: unknown) => { db.query = query; db.queryOptions = options; return { fetchNext: async () => ({ resources: [], continuationToken: 'next' }) } }, create: async (row: Row) => { db.writes++; if (db.rows.has(row.id)) throw { code: 409 }; db.rows.set(row.id, { ...row, _etag: 'initial' }); if (db.ambiguousCreate) { db.ambiguousCreate = false; throw { code: 503, retryAfterInMs: 0 } } } },
}) }))
beforeEach(() => { db.rows.clear(); db.race = false; db.retryRead = false; db.ambiguousCreate = false; db.writes = 0 })
it('validates, preserves revisions, and publishes idempotently under a race', async () => {
  await expect(saveStudio({})).rejects.toMatchObject({ status: 400 })
  expect(db.writes).toBe(0)
  const content = bundledStudioSkins()[0]
  const draft = await saveStudio(content)
  expect(draft.state).toBe('draft')
  expect(draft.revision).toMatch(/^[a-f0-9]{64}$/)
  expect(await saveStudio(content)).toEqual(draft)
  expect(db.writes).toBe(1)
  const changed = await saveStudio({ ...content, label: 'Changed' })
  expect(changed.revision).not.toBe(draft.revision)
  db.race = true
  const published = await publishStudio(draft.content.id, draft.revision)
  expect(published.state).toBe('published')
  expect(await publishStudio(draft.content.id, draft.revision)).toEqual(published)
  expect((await readStudio(changed.content.id, changed.revision)).state).toBe('draft')
})

it('rejects tampered stored records and wrong revision identities', async () => {
  const saved = await saveStudio(bundledStudioSkins()[0])
  const row = [...db.rows.values()][0]
  if (!row) throw new Error('Missing row')
  row.record.content.label = 'Tampered'
  await expect(readStudio(saved.content.id, saved.revision)).rejects.toThrow('Invalid content studio record')
  await expect(readStudio('green:monster-truck', saved.revision)).rejects.toMatchObject({ status: 404 })
})

it('retries transient reads and recovers an ambiguous create', async () => {
  db.ambiguousCreate = true
  const saved = await saveStudio(bundledStudioSkins()[0])
  expect(db.writes).toBe(2)
  db.retryRead = true
  expect(await readStudio(saved.content.id, saved.revision)).toEqual(saved)
})

it('rejects an upload containing only a PNG header before saving', async () => {
  const content = { id: 'yellow:fake', kind: 'vehicle-skin', label: 'Fake', rarity: 'Rare', car: 'yellow', artwork: { type: 'upload', width: 1, height: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ' } }
  await expect(saveStudio(content)).rejects.toMatchObject({ status: 400 })
  expect(db.writes).toBe(0)
})
it('backfills only missing thumbnails without changing a published revision', async () => {
  const content = bundledStudioSkins()[0]
  const saved = await saveStudio(content)
  const published = await publishStudio(saved.content.id, saved.revision)
  const thumbnail = { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', width: 2, height: 1 }
  const result = await saveStudio(content, thumbnail)
  expect(result).toEqual({ ...published, thumbnail })
  expect(await readStudio(saved.content.id, saved.revision)).toEqual(result)
  const writes = db.writes
  expect(await saveStudio(content, thumbnail)).toEqual(result)
  expect(db.writes).toBe(writes)
})
it('accepts a concurrent identical thumbnail backfill without losing the revision', async () => {
  const content = bundledStudioSkins()[0]
  const saved = await saveStudio(content)
  const thumbnail = { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', width: 2, height: 1 }
  db.race = true
  expect(await saveStudio(content, thumbnail)).toEqual({ ...saved, thumbnail })
})

it('discards only drafts without deleting immutable artwork and restores on explicit save', async () => {
  const content = bundledStudioSkins()[0]
  const saved = await saveStudio(content)
  await deleteStudio(saved.content.id, saved.revision)
  await deleteStudio(saved.content.id, saved.revision)
  expect(await readStudio(saved.content.id, saved.revision)).toEqual(saved)
  await expect(publishStudio(saved.content.id, saved.revision)).rejects.toMatchObject({ status: 409 })
  expect(await saveStudio(content)).toEqual(saved)
  await publishStudio(saved.content.id, saved.revision)
  await expect(deleteStudio(saved.content.id, saved.revision)).rejects.toMatchObject({ status: 409 })
})

it('keeps an exact discarded asset reference usable by a linked racer', async () => {
  const { saveRacer, publishRacer } = await import('../../src/admin/racerStore.js')
  const content = { id: 'card-art', kind: 'racer-card', label: 'Card', rarity: 'Common', car: 'blue', artwork: { type: 'upload', width: 2, height: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=' } }
  const asset = await saveStudio(content)
  const definition = { id: 'nova', label: 'Nova', avatar: { starterId: 'starter:rebel' }, cards: { Common: { id: asset.content.id, revision: asset.revision } } }
  const racer = await saveRacer(definition)
  await deleteStudio(asset.content.id, asset.revision)
  expect(await readStudio(asset.content.id, asset.revision)).toEqual({ ...asset, lifecycle: 'archived' })
  expect(await saveRacer(definition)).toEqual(racer)
  expect((await publishRacer(racer.definition.id, racer.revision)).state).toBe('published')
  await expect(publishStudio(asset.content.id, asset.revision)).rejects.toMatchObject({ status: 409 })
})

it('keeps the original exact artwork and publication through archive, trash and restore', async () => {
  const asset = await saveStudio({
    id: 'avatar-art', kind: 'avatar', label: 'Portrait', rarity: 'Common', car: 'blue',
    artwork: { type: 'upload', width: 2, height: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=' },
  })
  const { id } = asset.content
  const published = await publishStudio(id, asset.revision)
  const assertUnused = vi.fn(async () => undefined)
  const set = (action: 'archive' | 'restore' | 'trash') => setStudioArtworkLifecycle(id, asset.revision, action, assertUnused)
  db.race = true
  expect(await set('archive')).toEqual({ ...published, lifecycle: 'archived' })
  const writes = db.writes
  expect(await set('archive')).toEqual({ ...published, lifecycle: 'archived' })
  expect(db.writes).toBe(writes)
  expect(assertUnused).not.toHaveBeenCalled()
  expect(await set('trash')).toEqual({ ...published, lifecycle: 'trashed' })
  expect(assertUnused).toHaveBeenCalledExactlyOnceWith(published)
  expect(await saveStudio(asset.content)).toEqual({ ...published, lifecycle: 'trashed' })
  expect(await set('restore')).toEqual(published)
  expect(db.rows.size).toBe(1)
})

it('keeps the active default and explicitly includes legacy discarded artwork when requested', async () => {
  await listStudio(undefined, undefined, 'avatar')
  expect(db.query).toMatchObject({ query: expect.stringContaining('NOT IS_DEFINED(c.artworkLifecycle)') })
  expect(db.query).not.toMatchObject({ query: expect.stringContaining("c.artworkLifecycle = 'archived'") })
  await listStudio('page2', undefined, 'avatar', 'all')
  expect(db.query).toMatchObject({ query: expect.stringContaining("c.artworkLifecycle = 'archived'") })
  expect(db.query).toMatchObject({ query: expect.stringContaining("c.artworkLifecycle = 'trashed'") })
  expect(db.queryOptions).toMatchObject({ continuationToken: 'page2' })
})

it('applies asset kind and search within the paginated database query', async () => {
  expect(await listStudio('cursor', 'nova', 'avatar')).toEqual({ items: [], nextCursor: 'next' })
  expect(db.query).toMatchObject({ query: expect.stringContaining('c.record.content.kind = @contentKind'), parameters: expect.arrayContaining([{ name: '@contentKind', value: 'avatar' }, { name: '@search', value: 'nova' }]) })
  expect(db.queryOptions).toMatchObject({ continuationToken: 'cursor' })
  await listStudio()
  expect(db.query).toMatchObject({ parameters: expect.arrayContaining([{ name: '@contentKind', value: '' }]) })
})

it('upgrades an old thumbnail without changing a published skin or permitting a downgrade', async () => {
  const content = bundledStudioSkins()[0]
  const small = { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', width: 2, height: 1 }
  const large = { dataUrl: 'data:image/webp;base64,UklGRhgBAABXRUJQVlA4IAwBAABQGACdASoAAsAAPpFIoU0lpCMiICgAsBIJaW7hd2EaHAAAE94JyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIiB5OQ99snIe+2TkPfbKBl4uTkPfbJyHvtk5D34AgHvtk5D32ych77ZOREDych77ZOQ99snIe+2UDLxcnIe+2TkPfbJyHvwBAPfbJyHvtk5D32yciIHk5D32ych77ZOQ99soGXi5OQ99snIe+2TkPfgCAe+2TkPfbJyHvtkxAAD+/68UX//Ys5bAvH//+5wP+5wP+5wP424WMlNoFlRJsBAh5vmKh8xzvmOd8xzvmOd8xzvmOd8xzvmOd8wAAAAA', width: 512, height: 192 }
  const saved = await saveStudio(content, small)
  const published = await publishStudio(saved.content.id, saved.revision)
  const upgraded = await saveStudio(content, large)
  expect(upgraded).toEqual({ ...published, thumbnail: large })
  const writes = db.writes
  expect(await saveStudio(content, small)).toEqual(upgraded)
  expect(db.writes).toBe(writes)
})
