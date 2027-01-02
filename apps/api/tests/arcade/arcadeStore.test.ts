import type { ApiConfig } from '../../src/infrastructure/config.js'
import { registeredPlayerName } from '../../src/auth/playerNames.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ArcadeKind, ArcadeScheduled } from '../../../../src/domain/playground/arcade.js'
import { createPlayerTuning, PLAYER_TUNING_REVISION } from '../../../../src/domain/race/playerTuning.js'
import { ARCADE_PARTITION, changeArcadePublication as mutateCatalog, readArcadeBoard, readArcadeCatalog, readArcadeCourse, readArcadeDraft, readArcadeStudio, readPublishedArcadeDrafts, recordArcadeBest, stageArcade } from '../../src/arcade/store.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: (_config: ApiConfig, name: ContainerName) => container(name) }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => config }))
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: vi.fn(async () => 'Driver') }))
vi.mock('../../src/arcade/verifier.js', () => ({ validateArcadeLevel: vi.fn(async (level: { kind: string }) => ({ kind: level.kind, level })) }))

const config: ApiConfig = { cosmosEndpoint: 'https://example.com/', databaseId: 'test', googleClientId: 'test-client' }
type Row = Record<string, unknown> & { id: string; _etag?: string; draft?: { revision: string; createdAt: number; name: string; kind: string } }
type ContainerName = 'inbox' | 'records'
type BatchWrite =
  | { operationType: 'Create'; resourceBody: Row }
  | { operationType: 'Replace'; id: string; resourceBody: Row; ifMatch: string }
  | { operationType: 'Delete'; id: string }
  | { operationType: 'Patch'; id: string; ifMatch: string; resourceBody: { condition: string; operations: { path: string; value: unknown }[] } }
const rows: Record<ContainerName, Map<string, Row>> = { inbox: new Map(), records: new Map() }
const pointRead = vi.fn<(name: ContainerName, id: string, partition: string) => void>()
let nextEtag = 0
let beforeBatch: (() => Promise<void>) | undefined
const key = (partition: string, id: string) => `${partition}:${id}`

function publicationHistory(result: Row[], ownerKey: unknown, now: number) {
  const latest = new Map<string, number>()
  for (const row of result) {
    if (row.kind !== 'admin-arcade-draft-publication' || row.ownerKey !== ownerKey || (typeof row.startsAt === 'number' && row.startsAt > now)) continue
    const draftKey = String(row.draftKey)
    latest.set(draftKey, Math.max(latest.get(draftKey) ?? 0, Number(row.generation)))
  }
  return { resources: [...latest].map(([draftKey, generation]) => ({ draftKey, generation })) }
}

function batchAddress(partition: string, operation: BatchWrite) {
  return key(partition, operation.operationType === 'Create' ? operation.resourceBody.id : operation.id)
}

function batchStatusCode(operation: BatchWrite, previous: Row | undefined): number {
  switch (operation.operationType) {
    case 'Create': return previous ? 409 : 200
    case 'Delete': return previous ? 200 : 404
    case 'Replace': return previous?._etag === operation.ifMatch ? 200 : 412
    case 'Patch': {
      const match = operation.resourceBody.condition.match(/^FROM c WHERE c\._etag = (.+) AND GetCurrentTimestamp\(\) < (\d+)$/)
      if (!match || match[1] !== JSON.stringify(operation.ifMatch)) throw new Error('Missing Arcade patch guard.')
      return previous?._etag === operation.ifMatch && Date.now() < Number(match[2]) ? 200 : 412
    }
  }
}

function applyBatchWrite(map: Map<string, Row>, address: string, operation: BatchWrite) {
  if (operation.operationType === 'Delete') {
    map.delete(address)
    return
  }
  if (operation.operationType === 'Patch') {
    const previous = map.get(address)
    if (!previous) throw new Error('Missing Arcade catalog.')
    const fields = Object.fromEntries(operation.resourceBody.operations.map(({ path, value }) => [path.slice(1), value]))
    map.set(address, { ...previous, ...structuredClone(fields), _etag: String(++nextEtag) })
    return
  }
  map.set(address, { ...structuredClone(operation.resourceBody), _etag: String(++nextEtag) })
}

function container(name: ContainerName) {
  const map = rows[name]
  return {
    item(id: string, partition: string) {
      return {
        read: async () => {
          pointRead(name, id, partition)
          const row = map.get(key(partition, id))
          if (!row) throw { statusCode: 404 }
          return { resource: structuredClone(row) }
        },
        replace: async (value: Row, options: { accessCondition: { condition: string } }) => {
          const address = key(partition, id)
          const previous = map.get(address)
          if (!previous) throw { statusCode: 404 }
          if (previous._etag !== options.accessCondition.condition) throw { statusCode: 412 }
          map.set(address, { ...structuredClone(value), _etag: String(++nextEtag) })
        },
      }
    },
    items: {
      create: async (value: Row) => {
        const partition = name === 'records' ? String(value.leaderboardId) : String(value.userId)
        const address = key(partition, value.id)
        if (map.has(address)) throw { statusCode: 409 }
        map.set(address, { ...structuredClone(value), _etag: String(++nextEtag) })
      },
      batch: async (operations: BatchWrite[], partition: string) => {
        const callback = beforeBatch
        beforeBatch = undefined
        if (callback) await callback()
        const result = operations.map(operation => ({ statusCode: batchStatusCode(operation, map.get(batchAddress(partition, operation))) }))
        if (result.every(operation => operation.statusCode === 200)) {
          for (const operation of operations) applyBatchWrite(map, batchAddress(partition, operation), operation)
        }
        return { result }
      },
      query: (spec: { query: string; parameters?: { name: string; value: unknown }[] }, options: { partitionKey?: string }) => ({
        fetchAll: async () => {
          let result = [...map.values()].filter(row => !options.partitionKey ||
            (name === 'records' ? row.leaderboardId : row.userId) === options.partitionKey)
          if (spec.query.includes('GROUP BY c.draftKey'))
            return publicationHistory(result, spec.parameters?.find(item => item.name === '@ownerKey')?.value,
              Number(spec.parameters?.find(item => item.name === '@now')?.value))
          const revision = spec.parameters?.find(item => item.name === '@revision')?.value
          if (revision) result = result.filter(row => row.draft?.revision === revision)
          if (spec.query.includes('c.rankKey ASC')) result.sort((a, b) => String(a.rankKey).localeCompare(String(b.rankKey)))
          if (spec.query.includes('c.draft.createdAt DESC')) result.sort((a, b) => Number(b.draft?.createdAt) - Number(a.draft?.createdAt))
          if (spec.query.includes('AS draftKind')) return { resources: result.map(row => {
            const draft = row.draft
            if (!draft) throw new Error('Missing Arcade draft.')
            return { userId: row.userId, kind: row.kind, draftKind: draft.kind, name: draft.name, revision: draft.revision, createdAt: draft.createdAt }
          }) }
          if (/SELECT TOP 10\b/.test(spec.query)) result = result.slice(0, 10)
          else if (/SELECT TOP 1\b/.test(spec.query)) result = result.slice(0, 1)
          return { resources: structuredClone(result) }
        },
      }),
    },
  }
}

beforeEach(() => {
  rows.inbox.clear(); rows.records.clear(); nextEtag = 0
  pointRead.mockClear()
  beforeBatch = undefined
})
afterEach(() => { vi.restoreAllMocks() })

const level = { kind: 'time-bomb', route: [0, 1, 2] }
const draftKey = '6ecb7b53-7d99-4cec-9b74-372225408e06'
const bombDraft = { name: 'Bomb run', kind: 'time-bomb', level, now: 100 } as const

async function changeArcadePublication(config: ApiConfig, action: 'publish' | 'unpublish', kind: ArcadeKind,
  expectedRevision: string | null, draft?: string) {
  if (action === 'publish') {
    if (!draft) throw new Error('Missing test draft.')
    await mutateCatalog(config, { action, kind, expectedRevision, draft })
  } else {
    await mutateCatalog(config, { action, kind, expectedRevision })
  }
  return readArcadeStudio(config)
}

async function schedule(draft: { revision: string; kind: ArcadeKind }, startsAt: number) {
  const { catalogRevision, live } = await readArcadeStudio(config)
  const expectedRevision = live.find(item => item.kind === draft.kind)?.revision ?? null
  const change = { action: 'schedule', kind: draft.kind, draft: draft.revision, startsAt, expectedRevision, expectedCatalogRevision: catalogRevision } as const
  const revision = await mutateCatalog(config, change)
  const item = (await readArcadeStudio(config)).scheduled.find(entry => entry.revision === revision)
  if (!item) throw new Error('Missing scheduled Arcade edition.')
  return { change, item }
}

async function cancel(item: ArcadeScheduled) {
  const { catalogRevision, live } = await readArcadeStudio(config)
  return mutateCatalog(config, {
    action: 'cancel', kind: item.kind, revision: item.revision, expectedCatalogRevision: catalogRevision,
    expectedRevision: live.find(entry => entry.kind === item.kind)?.revision ?? null,
  })
}

it('activates the latest due frozen edition at its start and preserves earlier scores', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10)
  const old = await stageArcade(config, 'owner-subject', bombDraft)
  const original = await mutateCatalog(config, { action: 'publish', kind: old.kind, expectedRevision: null, draft: old.revision })
  if (!original) throw new Error('Missing original Arcade edition.')
  const originalCourse = await readArcadeCourse(config, old.kind, original)
  const score = { count: 0, timeMs: 900, distance: 0, car: 'red' } as const
  await recordArcadeBest(config, originalCourse, 'player', score)

  const firstDraft = await stageArcade(config, 'owner-subject', { ...bombDraft, name: 'First', save: { draftKey, generation: 1 } })
  const { item: first } = await schedule(firstDraft, 30)
  const nextDraft = await stageArcade(config, 'owner-subject', {
    ...bombDraft, name: 'Next', level: { ...level, route: [3, 2, 1] }, save: { draftKey, generation: 2 },
  })
  const { item: next } = await schedule(nextDraft, 60)
  expect((await readArcadeStudio(config)).scheduled).toEqual([first, next])
  expect(await readArcadeCatalog(config)).toEqual({
    live: [{ kind: old.kind, name: old.name, revision: original }], refreshAfterMs: 20,
  })
  await expect(readArcadeCourse(config, first.kind, first.revision)).rejects.toMatchObject({ status: 404 })
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([])

  clock.mockReturnValue(30)
  await expect(readArcadeCourse(config, old.kind, original)).rejects.toMatchObject({ status: 404 })
  const firstCourse = await readArcadeCourse(config, first.kind, first.revision)
  expect(firstCourse).toMatchObject({ name: 'First', level })
  expect(await readArcadeBoard(config, firstCourse, 'player')).toEqual({ revision: first.revision, entries: [] })
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([{ draftKey, generation: 1 }])

  clock.mockReturnValue(65)
  expect(await readArcadeCatalog(config)).toEqual({ live: [{ kind: next.kind, name: next.name, revision: next.revision }] })
  await expect(readArcadeCourse(config, first.kind, first.revision)).rejects.toMatchObject({ status: 404 })
  expect((await readArcadeBoard(config, originalCourse, 'player')).best).toEqual(score)
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([{ draftKey, generation: 2 }])
  await expect(cancel(next)).rejects.toMatchObject({ status: 409 })
  await mutateCatalog(config, { action: 'unpublish', kind: next.kind, expectedRevision: next.revision })
  expect(await readArcadeCatalog(config)).toEqual({ live: [] })
})

it('deduplicates a retry, rejects a stale catalog, and cancels a scheduled draft without publishing it', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10)
  const draft = await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 1 } })
  const { item, change } = await schedule(draft, 20)
  await expect(mutateCatalog(config, change)).resolves.toBe(item.revision)
  await expect(mutateCatalog(config, { ...change, startsAt: 21 })).rejects.toMatchObject({ status: 409 })
  await expect(schedule(draft, 20)).rejects.toMatchObject({ status: 409 })
  await expect(cancel(item)).resolves.toBe(item.revision)
  await expect(mutateCatalog(config, change)).rejects.toMatchObject({ status: 409 })
  clock.mockReturnValue(20)
  expect(await readArcadeCatalog(config)).toEqual({ live: [] })
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([])
})

it('preserves the activated edition when a cancellation crosses the cutoff in storage', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10)
  const draft = await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 1 } })
  const original = await mutateCatalog(config, { action: 'publish', kind: draft.kind, expectedRevision: null, draft: draft.revision })
  const { item } = await schedule(draft, 20)
  expect((await readArcadeCatalog(config)).live[0]?.revision).toBe(original)

  clock.mockReturnValue(19)
  beforeBatch = async () => {
    clock.mockReturnValue(20)
    expect((await readArcadeCatalog(config)).live[0]?.revision).toBe(item.revision)
  }
  await expect(cancel(item)).rejects.toMatchObject({ status: 409 })

  expect((await readArcadeCatalog(config)).live[0]?.revision).toBe(item.revision)
  await expect(readArcadeCourse(config, item.kind, item.revision)).resolves.toMatchObject({ level })
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([{ draftKey, generation: 1 }])
})

it('atomically admits one of two rotations from the same catalog version', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(10)
  const draft = await stageArcade(config, 'owner-subject', bombDraft)
  const first = { action: 'schedule', kind: draft.kind, draft: draft.revision, startsAt: 20,
    expectedRevision: null, expectedCatalogRevision: null } as const
  const results = await Promise.allSettled([mutateCatalog(config, first), mutateCatalog(config, { ...first, startsAt: 25 })])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 409 } })
  expect((await readArcadeStudio(config)).scheduled).toHaveLength(1)
  expect([...rows.inbox.values()].filter(row => row.kind === 'arcade-course')).toHaveLength(1)
})

it('keeps staged drafts private to the admin catalog and publishes a fresh immutable revision', async () => {
  const draft = await stageArcade(config, 'owner-subject', { name: 'Bomb run', kind: 'time-bomb', level, now: 100 })
  expect(await readArcadeCatalog(config)).toEqual({ live: [] })
  expect((await readArcadeStudio(config)).drafts).toEqual([draft])
  const studio = await changeArcadePublication(config, 'publish', 'time-bomb', null, draft.revision)
  const publication = studio.live[0]
  if (!publication) throw new Error('Published Arcade card missing.')
  expect(publication).toMatchObject({ kind: 'time-bomb', name: draft.name })
  expect(publication?.revision).not.toBe(draft.revision)
  pointRead.mockClear()
  expect(await readArcadeCourse(config, 'time-bomb', publication.revision)).toMatchObject({ level, name: draft.name })
  expect(pointRead.mock.calls).toEqual([
    ['inbox', 'arcade-catalog', ARCADE_PARTITION],
    ['inbox', `time-bomb-${publication.revision}`, ARCADE_PARTITION],
  ])
  await expect(changeArcadePublication(config, 'unpublish', 'time-bomb', null)).rejects.toMatchObject({ status: 409 })
  expect((await changeArcadePublication(config, 'unpublish', 'time-bomb', publication.revision)).live).toEqual([])
  await expect(readArcadeCourse(config, 'time-bomb', publication.revision)).rejects.toMatchObject({ status: 404 })
})

it('replaces only the saved draft revision and keeps the published snapshot intact', async () => {
  const first = await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 1 } })
  expect(await readArcadeCatalog(config)).toEqual({ live: [] })
  await expect(readArcadeCourse(config, 'time-bomb', first.revision)).rejects.toMatchObject({ status: 404 })
  const { live: [publication] } = await changeArcadePublication(config, 'publish', 'time-bomb', null, first.revision)
  if (!publication) throw new Error('Published Arcade card missing.')

  const updatedLevel = { ...level, route: [0, 2, 1] }
  const final = await stageArcade(config, 'owner-subject', {
    ...bombDraft, name: 'Revised Bomb run', level: updatedLevel, now: 200, save: { draftKey, generation: 2 },
  })
  expect((await readArcadeStudio(config)).drafts).toEqual([final])
  expect(await readArcadeDraft(config, final.revision)).toEqual({
    name: 'Revised Bomb run', kind: 'time-bomb', revision: final.revision, level: updatedLevel,
  })
  await expect(readArcadeDraft(config, first.revision)).rejects.toMatchObject({ status: 404 })
  await expect(changeArcadePublication(config, 'publish', 'time-bomb', publication.revision, first.revision)).rejects.toMatchObject({ status: 404 })
  expect(await readArcadeCourse(config, 'time-bomb', publication.revision)).toEqual({ ...publication, level })
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([{ draftKey, generation: 1 }])
})

it('tracks the latest successful publication per owner draft key after replacing and withdrawing editions', async () => {
  const first = await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 1 } })
  const { live: [oldEdition] } = await changeArcadePublication(config, 'publish', 'time-bomb', null, first.revision)
  if (!oldEdition) throw new Error('Published Arcade card missing.')
  const latest = await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 3 } })
  const { live: [newEdition] } = await changeArcadePublication(config, 'publish', 'time-bomb', oldEdition.revision, latest.revision)
  if (!newEdition) throw new Error('Replacement Arcade card missing.')
  await changeArcadePublication(config, 'unpublish', 'time-bomb', newEdition.revision)

  const other = await stageArcade(config, 'other-subject', { ...bombDraft, save: { draftKey, generation: 8 } })
  await changeArcadePublication(config, 'publish', 'time-bomb', null, other.revision)
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([{ draftKey, generation: 3 }])
  expect(await readPublishedArcadeDrafts(config, 'other-subject')).toEqual([{ draftKey, generation: 8 }])
})

it.each([false, true])('leaves the losing draft visible after concurrent publications (existing catalog: %s)', async (hasCatalog) => {
  let expectedRevision: string | null = null
  if (hasCatalog) {
    const legacy = await stageArcade(config, 'owner-subject', bombDraft)
    const { live: [current] } = await changeArcadePublication(config, 'publish', 'time-bomb', null, legacy.revision)
    if (!current) throw new Error('Initial Arcade card missing.')
    expectedRevision = current.revision
  }
  const first = await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 1 } })
  const alternativeKey = '7ecb7b53-7d99-4cec-9b74-372225408e06'
  const second = await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey: alternativeKey, generation: 1 } })
  const [winner, loser] = await Promise.allSettled([
    changeArcadePublication(config, 'publish', 'time-bomb', expectedRevision, first.revision),
    changeArcadePublication(config, 'publish', 'time-bomb', expectedRevision, second.revision),
  ])
  expect(winner.status).toBe('fulfilled')
  expect(loser).toMatchObject({ status: 'rejected', reason: { status: 409 } })
  expect(await readPublishedArcadeDrafts(config, 'owner-subject')).toEqual([{ draftKey, generation: 1 }])
})

it('deduplicates an identical save retry and rejects a different payload at the same generation', async () => {
  const input = { ...bombDraft, save: { draftKey, generation: 1 } }
  const first = await stageArcade(config, 'owner-subject', input)
  expect(await stageArcade(config, 'owner-subject', { ...input, now: 200 })).toEqual(first)
  await expect(stageArcade(config, 'owner-subject', { ...input, name: 'Another course', now: 300 })).rejects.toMatchObject({ status: 409 })
  expect((await readArcadeStudio(config)).drafts).toEqual([first])
})

it('scopes a draft key by owner and keeps identical legacy snapshots separate', async () => {
  const legacy = await stageArcade(config, 'owner-subject', bombDraft)
  const first = await stageArcade(config, 'owner-subject', { ...bombDraft, now: 200, save: { draftKey, generation: 1 } })
  const other = await stageArcade(config, 'other-subject', { ...bombDraft, now: 300, save: { draftKey, generation: 1 } })
  expect(new Set([legacy.revision, first.revision, other.revision]).size).toBe(3)

  const final = await stageArcade(config, 'owner-subject', { ...bombDraft, now: 400, save: { draftKey, generation: 2 } })
  expect((await readArcadeStudio(config)).drafts).toEqual([final, other, legacy])
  await expect(readArcadeDraft(config, first.revision)).rejects.toMatchObject({ status: 404 })
  expect(await stageArcade(config, 'owner-subject', { ...bombDraft, now: 500 })).toEqual(legacy)
})

it('retries a newer save when an earlier generation wins a concurrent create', async () => {
  const [first, final] = await Promise.all([
    stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 1 } }),
    stageArcade(config, 'owner-subject', { ...bombDraft, now: 200, save: { draftKey, generation: 2 } }),
  ])
  expect((await readArcadeStudio(config)).drafts).toEqual([final])
  await expect(readArcadeDraft(config, first.revision)).rejects.toMatchObject({ status: 404 })
})

it('rejects an older save after a newer generation wins the conditional replace', async () => {
  await stageArcade(config, 'owner-subject', { ...bombDraft, save: { draftKey, generation: 1 } })
  const [newer, older] = await Promise.allSettled([
    stageArcade(config, 'owner-subject', { ...bombDraft, now: 200, save: { draftKey, generation: 3 } }),
    stageArcade(config, 'owner-subject', { ...bombDraft, now: 300, save: { draftKey, generation: 2 } }),
  ])
  expect(older).toMatchObject({ status: 'rejected', reason: { status: 409 } })
  if (newer.status === 'rejected') throw newer.reason
  expect((await readArcadeStudio(config)).drafts).toEqual([newer.value])
})

it('returns at most ten entries and keeps the viewer’s personal best separate without exposing account IDs', async () => {
  const draft = await stageArcade(config, 'owner-subject', { name: 'Bomb run', kind: 'time-bomb', level, now: 100 })
  const card = (await changeArcadePublication(config, 'publish', 'time-bomb', null, draft.revision)).live[0]
  if (!card) throw new Error('Published Arcade card missing.')
  const published = card
  const course = await readArcadeCourse(config, 'time-bomb', published.revision)
  for (let index = 0; index < 12; index++) {
    await recordArcadeBest(config, course, `player-${index}`, { count: 0, timeMs: index === 0 ? 5000 : index * 100, distance: 0, car: 'blue' })
  }
  pointRead.mockClear()
  const board = await readArcadeBoard(config, course, 'player-0')
  expect(board.entries).toHaveLength(10)
  expect(board.entries[0]).toMatchObject({ timeMs: 100, mine: false })
  expect(board.best).toEqual({ count: 0, timeMs: 5000, distance: 0, car: 'blue' })
  expect(JSON.stringify(board)).not.toContain('player-0')
  expect(pointRead).toHaveBeenCalledExactlyOnceWith('records', expect.any(String), expect.any(String))
  expect(vi.mocked(registeredPlayerName)).toHaveBeenCalled()
})

it('keeps one personal best and orders coin rush by count then time using a scalar index key', async () => {
  const draft = await stageArcade(config, 'owner-subject', { name: 'Coins', kind: 'coin-rush', level: { kind: 'coin-rush' }, now: 100 })
  const card = (await changeArcadePublication(config, 'publish', 'coin-rush', null, draft.revision)).live[0]
  if (!card) throw new Error('Published Arcade card missing.')
  const published = card
  const course = await readArcadeCourse(config, 'coin-rush', published.revision)
  await recordArcadeBest(config, course, 'player-a', { count: 4, timeMs: 100, distance: 0, car: 'blue' })
  await recordArcadeBest(config, course, 'player-a', { count: 3, timeMs: 50, distance: 0, car: 'red' })
  await recordArcadeBest(config, course, 'player-b', { count: 5, timeMs: 500, distance: 0, car: 'blue' })
  pointRead.mockClear()
  const board = await readArcadeBoard(config, course, 'player-a')
  expect(board.entries.map(item => [item.count, item.timeMs])).toEqual([[5, 500], [4, 100]])
  expect(board.best).toEqual({ count: 4, timeMs: 100, distance: 0, car: 'blue' })
  expect(pointRead).not.toHaveBeenCalled()
})

it('keeps the winning car and tuning with the one best score and exposes only build fields', async () => {
  const draft = await stageArcade(config, 'owner-subject', { name: 'Bomb run', kind: 'time-bomb', level, now: 100 })
  const card = (await changeArcadePublication(config, 'publish', 'time-bomb', null, draft.revision)).live[0]
  if (!card) throw new Error('Published Arcade card missing.')
  const course = await readArcadeCourse(config, 'time-bomb', card.revision)
  const tuning = createPlayerTuning({ revision: PLAYER_TUNING_REVISION,
    allocation: { speed: 6, acceleration: 4, handling: 5, braking: 5, offroad: 5 } })
  await recordArcadeBest(config, course, 'player-a', { count: 0, timeMs: 900, distance: 0, car: 'red', playerTuning: tuning })
  await recordArcadeBest(config, course, 'player-a', { count: 0, timeMs: 1100, distance: 0, car: 'blue' })
  expect((await readArcadeBoard(config, course, 'player-a')).best).toEqual({
    count: 0, timeMs: 900, distance: 0, car: 'red', playerTuning: tuning,
  })
  await recordArcadeBest(config, course, 'player-a', { count: 0, timeMs: 800, distance: 0, car: 'blue' })
  const board = await readArcadeBoard(config, course, 'player-a')
  expect(board.best).toEqual({ count: 0, timeMs: 800, distance: 0, car: 'blue' })
  expect(board.entries[0]).toMatchObject({ car: 'blue', timeMs: 800, mine: true })
  expect(JSON.stringify(board)).not.toContain('player-a')
})
