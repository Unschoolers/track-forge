import type { ApiConfig } from '../../src/infrastructure/config.js'
import { registeredPlayerName } from '../../src/auth/playerNames.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPlayerTuning, PLAYER_TUNING_REVISION } from '../../../../src/domain/race/playerTuning.js'
import { changeArcadePublication, readArcadeBoard, readArcadeCatalog, readArcadeCourse, readArcadeStudio, recordArcadeBest, stageArcade } from '../../src/arcade/store.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: (_config: ApiConfig, name: ContainerName) => container(name) }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => config }))
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: vi.fn(async () => 'Driver') }))
vi.mock('../../src/arcade/verifier.js', () => ({ validateArcadeLevel: vi.fn(async (level: { kind: string }) => ({ kind: level.kind, level })) }))

const config: ApiConfig = { cosmosEndpoint: 'https://example.com/', databaseId: 'test', googleClientId: 'test-client' }
type Row = Record<string, unknown> & { id: string; _etag?: string; draft?: { revision: string; createdAt: number; name: string; kind: string } }
type ContainerName = 'inbox' | 'records'
const rows: Record<ContainerName, Map<string, Row>> = { inbox: new Map(), records: new Map() }
let nextEtag = 0
const key = (partition: string, id: string) => `${partition}:${id}`

function container(name: ContainerName) {
  const map = rows[name]
  return {
    item(id: string, partition: string) {
      return {
        read: async () => {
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
      upsert: async (value: Row) => {
        const partition = String(value.userId)
        map.set(key(partition, value.id), { ...structuredClone(value), _etag: String(++nextEtag) })
      },
      query: (spec: { query: string; parameters?: { name: string; value: unknown }[] }, options: { partitionKey?: string }) => ({
        fetchAll: async () => {
          let result = [...map.values()].filter(row => !options.partitionKey ||
            (name === 'records' ? row.leaderboardId : row.userId) === options.partitionKey)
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
})
afterEach(() => { vi.restoreAllMocks() })

const level = { kind: 'time-bomb', route: [0, 1, 2] }

it('keeps staged drafts private to the admin catalog and publishes a fresh immutable revision', async () => {
  const draft = await stageArcade(config, 'owner-subject', { name: 'Bomb run', kind: 'time-bomb', level, now: 100 })
  expect(await readArcadeCatalog(config)).toEqual({ live: [] })
  expect((await readArcadeStudio(config)).drafts).toEqual([draft])
  const studio = await changeArcadePublication(config, 'publish', 'time-bomb', null, draft.revision)
  const publication = studio.live[0]
  if (!publication) throw new Error('Published Arcade card missing.')
  expect(publication).toMatchObject({ kind: 'time-bomb', name: draft.name })
  expect(publication?.revision).not.toBe(draft.revision)
  expect(await readArcadeCourse(config, 'time-bomb', publication.revision)).toMatchObject({ level, name: draft.name })
  await expect(changeArcadePublication(config, 'unpublish', 'time-bomb', null)).rejects.toMatchObject({ status: 409 })
  expect((await changeArcadePublication(config, 'unpublish', 'time-bomb', publication.revision)).live).toEqual([])
  await expect(readArcadeCourse(config, 'time-bomb', publication.revision)).rejects.toMatchObject({ status: 404 })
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
  const board = await readArcadeBoard(config, course, 'player-0')
  expect(board.entries).toHaveLength(10)
  expect(board.entries[0]).toMatchObject({ timeMs: 100, mine: false })
  expect(board.best).toEqual({ count: 0, timeMs: 5000, distance: 0, car: 'blue' })
  expect(JSON.stringify(board)).not.toContain('player-0')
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
  const board = await readArcadeBoard(config, course, 'player-a')
  expect(board.entries.map(item => [item.count, item.timeMs])).toEqual([[5, 500], [4, 100]])
  expect(board.best).toEqual({ count: 4, timeMs: 100, distance: 0, car: 'blue' })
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
