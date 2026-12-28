import { resolveAccountKind } from '../../src/auth/identityStore.js'
import { resolveCupConfiguration } from '../../src/cups/weeklyCupResolution.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { changeFencedProgress, changeProgress } from '../../src/progression/repository.js'
import { grantCollectibleOutfit, grantRacerCard, grantVintageSkin, grantVehicleSkin } from '../../src/progression/progress.js'
import { registerPodiumCandidate, reconcilePodiumCandidates, settlePodium, weeklyBoardPartition, frozenCupCounts, WITHDRAWN_CUP_RANK } from '../../src/cups/cupPodium.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../src/domain/race/cupEarlyAdvance.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { podiumOutfit } from '../../../../src/domain/progression/outfits.js'
import { awardOutfit } from '../../../../src/domain/progression/racerCards.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { partitionedNaturalWeekAt } from '../../src/cups/cupPartitionCalendar.js'
import { claimPartitionedPlacement, reconcilePartitionedCompletions } from '../../src/cups/cupPartitionRewards.js'
import { cupOwnerRewardFence } from '../../src/cups/cupOwnerInventory.js'
import { CupFinalizingError } from '../../src/cups/cupEffectiveSchedule.js'
import { PODIUM_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'

vi.mock('../../src/auth/identityStore.js', () => ({ resolveAccountKind: vi.fn(async () => 'registered') }))
vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn(async () => undefined), lockCupForResult: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ changeProgress: vi.fn(), changeFencedProgress: vi.fn() }))
vi.mock('../../src/cups/cupPartitionRewards.js', () => ({ claimPartitionedPlacement: vi.fn(), reconcilePartitionedCompletions: vi.fn() }))
vi.mock('../../src/cups/cupOwnerInventory.js', () => ({ cupOwnerRewardFence: vi.fn() }))
vi.mock('../../src/cups/cupPartitionCalendar.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/cupPartitionCalendar.js')>(), partitionedNaturalWeekAt: vi.fn(),
}))
vi.mock('../../src/progression/progress.js', () => ({ grantCollectibleOutfit: vi.fn(), grantRacerCard: vi.fn(), grantVintageSkin: vi.fn(), grantVehicleSkin: vi.fn() }))
vi.mock('../../src/cups/weeklyCupResolution.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/cups/weeklyCupResolution.js')>()
  return { ...actual, resolveCupConfiguration: vi.fn(actual.resolveCupConfiguration) }
})

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const week = PODIUM_CUP_START
const close = weeklyCup(week).endsAt + 300000
const board = weeklyBoardPartition(week, 'normal')
type Row = Record<string, unknown> & { id: string; kind: string; userId?: string; leaderboardId?: string; _etag?: string }
const records = new Map<string, Row>()
const players = new Map<string, Row>()
const grants = new Set<string>()
const awards = new Map<string, Parameters<typeof grantRacerCard>[1]>()
const standingsQueries = vi.fn()
const candidateWrite = vi.fn<(row: Row) => void>()
const key = (partition: string, id: string) => `${partition}:${id}`
function addResult(owner: string, timeMs: number, car = weeklyCup(week).car) {
  const id = digest(JSON.stringify(['casual-cup-best', board, owner]))
  records.set(key(board, id), { id, kind: 'casual-cup-best', leaderboardId: board, timeMs, car })
  return id
}
beforeEach(() => {
  vi.resetAllMocks()
  records.clear(); players.clear(); grants.clear(); awards.clear()
  vi.mocked(reconcilePartitionedCompletions).mockResolvedValue({ recovered: 0, more: false })
  vi.mocked(partitionedNaturalWeekAt).mockResolvedValue(undefined)
  vi.mocked(claimPartitionedPlacement).mockResolvedValue(null)
  vi.mocked(changeFencedProgress).mockImplementation(async (_config, owner, fn, fence) => { await fence(); return fn({ userId: owner } as Parameters<typeof fn>[0]) })
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => {
    const rows = name === 'records' ? records : players
    return {
      item: (id: string, partition: string) => ({
        read: async () => {
          const resource = rows.get(key(partition, id))
          return { resource, statusCode: resource ? 200 : 404 }
        },
        replace: async (row: Row, options?: { accessCondition?: { condition: string } }) => {
          const k = key(partition, id)
          const current = rows.get(k)
          if (options?.accessCondition && current?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
          if (name === 'players') candidateWrite(row)
          rows.set(k, { ...row, _etag: `${current?._etag ?? ''}-updated` })
        },
      }),
      items: {
        batch: async (operations: { operationType: string; id?: string; resourceBody?: Row }[], partition: string) => {
          const [first, second] = operations
          expect(first?.operationType).toBe('Create')
          expect(first?.resourceBody?.kind).toBe('session-observation')
          expect(first?.resourceBody?.leaderboardId ?? first?.resourceBody?.userId).toBe(partition)
          expect(second).toEqual({ operationType: 'Delete', id: first?.resourceBody?.id })
          expect(operations).toHaveLength(2)
          return { result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': 'board-session' } }
        },
        create: async (row: Row) => {
          const k = key(String(row.leaderboardId ?? row.userId), row.id)
          if (rows.has(k)) throw { statusCode: 409 }
          rows.set(k, { ...row, _etag: 'created' })
        },
        query: (spec: { query: string; parameters: { name: string; value: unknown }[] }, options: { partitionKey: string }) => ({
          fetchAll: async () => {
            const candidates = [...rows.values()].filter(row => (row.leaderboardId ?? row.userId) === options.partitionKey)
            if (name === 'records' && spec.query.includes('SUM(IIF')) {
              standingsQueries(spec)
              const rankingRows = candidates.filter(row => ['casual-cup-best', WITHDRAWN_CUP_RANK].includes(row.kind) &&
                row.car === spec.parameters.find(param => param.name === '@car')?.value)
              const time = Number(spec.parameters.find(param => param.name === '@time')?.value)
              return { resources: [{ entrants: rankingRows.length, faster: rankingRows.filter(row => Number(row.timeMs) < time).length }] }
            }
            const checked = spec.query.includes('ORDER BY c.lastCheckedAt')
            const limit = Number(/SELECT TOP (\d+)/.exec(spec.query)?.[1] ?? 26)
            const order = checked ? 'lastCheckedAt' : 'week'
            return { resources: name === 'records' ? []
              : candidates.filter(row => row.kind === 'cup-podium-candidate' && row.status === 'pending' &&
                Number(row.week) <= Number(spec.parameters.find(param => param.name === '@closed')?.value) &&
                (row.lastCheckedAt !== undefined) === checked).sort((a, b) => Number(a[order]) - Number(b[order])).slice(0, limit) }
          },
        }),
      },
    } as unknown as ReturnType<typeof cosmosContainer>
  })
  vi.mocked(grantVehicleSkin).mockImplementation((progress, id) => { grants.add(`${progress.userId}:${id}`); return progress })
  vi.mocked(grantVintageSkin).mockImplementation(progress => { grants.add(`${progress.userId}:vintage`); return progress })
  vi.mocked(grantRacerCard).mockImplementation((progress, award) => { awards.set(progress.userId, award); grants.add(`${progress.userId}:${awardOutfit(award)}`); return progress })
  vi.mocked(grantCollectibleOutfit).mockImplementation((progress, id) => { grants.add(`${progress.userId}:${id}`); return progress })
  vi.mocked(changeProgress).mockImplementation(async (_config, owner, fn) => fn({ userId: owner } as Parameters<typeof fn>[0]))
})

it('settles all finishers with ties and retains ranks after closed withdrawal', async () => {
  addResult('wrong-car', 50, 'red')
  const first = addResult('first', 100)
  addResult('second', 200)
  addResult('third', 300)
  addResult('tied', 300)
  addResult('fourth', 301)
  const reward = `${weeklyCup(week).car}:s1-legendary`
  await expect(settlePodium(config, 'first', week, 'normal', close - 1)).rejects.toThrow('finalized')
  expect(grants.size).toBe(0)
  expect(await settlePodium(config, 'first', week, 'normal', close)).toBe(reward)
  records.set(key(board, first), { id: first, leaderboardId: board, car: weeklyCup(week).car, timeMs: 100, kind: WITHDRAWN_CUP_RANK })
  expect(await settlePodium(config, 'first', week, 'normal', close)).toBe(reward)
  expect(await settlePodium(config, 'third', week, 'normal', close)).toBe(reward)
  expect(await settlePodium(config, 'tied', week, 'normal', close)).toBe(reward)
  expect(await settlePodium(config, 'fourth', week, 'normal', close)).toBe(`${weeklyCup(week).car}:s1-common`)
  expect(awards.get('tied')).toMatchObject({ rank: 3, entrants: 5, revealed: false })
  expect(awards.get('fourth')).toMatchObject({ rank: 5, entrants: 5 })
  expect(await settlePodium(config, 'wrong-car', week, 'normal', close)).toBeNull()
  expect(await settlePodium(config, 'missing', week, 'normal', close)).toBeNull()
  expect([...grants]).toEqual([`first:${reward}`, `third:${reward}`, `tied:${reward}`, `fourth:${weeklyCup(week).car}:s1-common`])
  expect(standingsQueries).toHaveBeenCalledTimes(5)
  expect(records.size).toBe(6)
  const query = standingsQueries.mock.calls[0]?.[0].query
  expect(query).toContain('COUNT(1)')
  expect(query).toContain('SUM(IIF(c.timeMs < @time, 1, 0))')
})

it('reads entrant and strict-faster counts together for each eligible settlement', async () => {
  addResult('first', 100)
  addResult('second', 200)
  expect(await settlePodium(config, 'first', week, 'normal', close)).toBe(`${weeklyCup(week).car}:s1-legendary`)
  expect(await settlePodium(config, 'second', week, 'normal', close)).toBe(`${weeklyCup(week).car}:s1-legendary`)
  expect(awards.get('second')).toMatchObject({ rank: 2, entrants: 2 })
  expect(standingsQueries).toHaveBeenCalledTimes(2)
})

it('reconciles a registered candidate once, and never grants for completion without a published time', async () => {
  await registerPodiumCandidate(config, 'winner', week, 'normal')
  await registerPodiumCandidate(config, 'winner', week, 'normal')
  await registerPodiumCandidate(config, 'missing', week, 'normal')
  addResult('winner', 100)
  expect(await reconcilePodiumCandidates(config, 'winner', close - 1)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
  expect(await reconcilePodiumCandidates(config, 'winner', close)).toEqual({ recovered: 1, finalizingWeeks: [], more: false })
  expect(await reconcilePodiumCandidates(config, 'winner', close)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
  expect(await reconcilePodiumCandidates(config, 'missing', close)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
  expect(grants.size).toBe(1)
})

it('discovers an already-published first Blue Cup result without requiring a new race', async () => {
  addResult('returning-player', 100)
  expect(await reconcilePodiumCandidates(config, 'returning-player', close - 1)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
  expect(await reconcilePodiumCandidates(config, 'returning-player', close)).toEqual({ recovered: 1, finalizingWeeks: [], more: false })
  expect(awards.get('returning-player')).toMatchObject({ week, car: 'blue', rank: 1, revealed: false })
  expect(await reconcilePodiumCandidates(config, 'returning-player', close)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
})

it('grants the skin only for the Vintage podium, not the regular Yellow Cup', async () => {
  for (const eventWeek of [week + 7, week + 14]) {
    const event = weeklyCup(eventWeek)
    const partition = weeklyBoardPartition(eventWeek, 'normal')
    for (const [i, owner] of ['one', 'two', 'three', 'four'].entries()) {
      const id = digest(JSON.stringify(['casual-cup-best', partition, owner]))
      records.set(key(partition, id), { id, kind: 'casual-cup-best', leaderboardId: partition, timeMs: (i + 1) * 100, car: event.car })
    }
    await expect(settlePodium(config, 'one', eventWeek, 'normal', event.endsAt + 300000)).resolves.toBe(`${event.car}:s1-legendary`)
    await settlePodium(config, 'four', eventWeek, 'normal', event.endsAt + 300000)
  }
  expect(grantVintageSkin).toHaveBeenCalledTimes(1)
  expect(grants.has('one:vintage')).toBe(true)
  expect(grants.has('four:vintage')).toBe(false)
})

it('does not create a candidate for players without a published Blue Cup result', async () => {
  expect(await reconcilePodiumCandidates(config, 'no-result', close)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
  expect(players.size).toBe(0)
})

it('settles the persisted featured car and records the published revision on the award', async () => {
  const snapshot = { ...weeklyCup(week), car: 'green' as const,
    reward: 'green:world-cup-racer', podiumReward: 'green:podium-racer' }
  const manifest = { ...historicalCupManifest(week), snapshot, revision: cupSnapshotRevision(snapshot), _etag: '1' }
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  addResult('remote-winner', 200, 'green')
  addResult('bundled-car', 100, 'blue')
  expect(await settlePodium(config, 'remote-winner', week, 'normal', close)).toBe('green:s1-legendary')
  expect(awards.get('remote-winner')).toMatchObject({ car: 'green', week, rank: 1, entrants: 1, cupRevision: manifest.revision })
  expect(await settlePodium(config, 'bundled-car', week, 'normal', close)).toBeNull()
})

it('settles a configured Monster Truck reward only for eligible podium finishers', async () => {
  const snapshot = { ...weeklyCup(week), car: 'green' as const,
    reward: 'green:world-cup-racer', podiumReward: 'green:podium-racer',
    extraReward: { skinId: 'green:monster-truck' as const, topRank: 3 as const } }
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot, revision: cupSnapshotRevision(snapshot), _etag: '1' })
  for (const [index, owner] of ['one', 'two', 'three', 'four'].entries()) addResult(owner, (index + 1) * 100, 'green')
  for (const owner of ['one', 'two', 'three', 'four']) await settlePodium(config, owner, week, 'normal', close)
  expect(grantVehicleSkin).toHaveBeenCalledTimes(3)
  expect(grants.has('one:green:monster-truck')).toBe(true)
  expect(grants.has('four:green:monster-truck')).toBe(false)
})

it('recovers a lost Vintage grant acknowledgement without duplicating the podium rewards when no manifest exists', async () => {
  const manifestStore = await vi.importActual<typeof import('../../src/cups/weeklyCupManifestStore.js')>('../../src/cups/weeklyCupManifestStore.js')
  vi.mocked(readCupManifest).mockImplementation(manifestStore.readCupManifest)
  const real = await vi.importActual<typeof import('../../src/progression/progress.js')>('../../src/progression/progress.js')
  vi.mocked(grantVintageSkin).mockImplementation(real.grantVintageSkin)
  vi.mocked(grantRacerCard).mockImplementation(real.grantRacerCard)
  vi.mocked(grantCollectibleOutfit).mockImplementation(real.grantCollectibleOutfit)
  const event = weeklyCup(week + 7)
  const now = event.endsAt + 300000
  const partition = weeklyBoardPartition(event.week, 'normal')
  const owners = ['first', 'second', 'third', 'fourth']
  const inventories = new Map(owners.map(owner => [owner, real.createProgress(owner, now)]))
  let lost = true
  vi.mocked(changeProgress).mockImplementation(async (_config, owner, change) => {
    const current = inventories.get(owner)
    if (!current) throw new Error('Missing inventory')
    const next = change(current)
    inventories.set(owner, next)
    if (lost) {
      lost = false
      throw Object.assign(new Error('Write acknowledged too late'), { statusCode: 503, retryAfterInMs: 0 })
    }
    return next
  })
  for (const [index, owner] of owners.entries()) {
    const id = digest(JSON.stringify(['casual-cup-best', partition, owner]))
    records.set(key(partition, id), { id, kind: 'casual-cup-best', leaderboardId: partition, timeMs: 100 + index, car: 'yellow' })
    await registerPodiumCandidate(config, owner, event.week, 'normal')
  }
  for (const [index, owner] of owners.entries()) {
    expect(await reconcilePodiumCandidates(config, owner, now)).toEqual({ recovered: 1, finalizingWeeks: [], more: false })
    expect(await reconcilePodiumCandidates(config, owner, now)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
    const inventory = inventories.get(owner)
    expect(inventory?.racerCards).toEqual([{ week: event.week, car: 'yellow', rank: index + 1, entrants: 4, revealed: false }])
    expect(inventory?.ownedOutfits).toEqual(index < 3 ? ['yellow:s1-legendary'] : ['yellow:s1-common'])
    expect(inventory?.vintageSkin).toBe(index < 3 ? 'owned' : undefined)
  }
})

it('discovers and settles early-closed candidates before Monday after the existing grace period', async () => {
  const cup = weeklyCup(week), next = weeklyCup(week + 7)
  const cutoff = cup.startsAt + 86400000
  const plan = requireFixture(planEarlyCupAdvance({ snapshot: cup, revision: cupSnapshotRevision(cup) },
    { snapshot: next, revision: cupSnapshotRevision(next) }, cutoff))
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, id) => id === week ?
    { state: { ...newCupLifecycle(week), committed: { token: 'a'.repeat(32), plan } }, etag: '1' } : undefined)
  addResult('first', 100)
  await registerPodiumCandidate(config, 'first', week, 'normal')
  await expect(settlePodium(config, 'first', week, 'normal', cutoff + 299999)).rejects.toThrow('finalized')
  expect(await reconcilePodiumCandidates(config, 'first', cutoff + 300000)).toEqual({ recovered: 1, finalizingWeeks: [], more: false })
  expect(awards.get('first')).toMatchObject({ rank: 1, entrants: 1 })
  expect(await reconcilePodiumCandidates(config, 'first', cutoff + 300000)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
})

it('does not grant podium rewards while a durable score reservation is unresolved', async () => {
  vi.mocked(readCupLifecycle).mockResolvedValue({ state: { ...newCupLifecycle(week),
    writers: [{ token: 'a'.repeat(32), week, purpose: 'score' }] }, etag: '1' })
  addResult('first', 100)
  await expect(settlePodium(config, 'first', week, 'normal', close)).rejects.toThrow('finalized')
  expect(awards.size).toBe(0)
})

it('keeps tied ranks and the original entrant count from the anonymous closure snapshot', () => {
  const times = [100, 200, 200, 400]
  expect(frozenCupCounts(times, 200)).toEqual({ entrants: 4, faster: 1 })
  expect(frozenCupCounts(times, 400)).toEqual({ entrants: 4, faster: 3 })
  expect(() => frozenCupCounts(times, 300)).toThrow('missing from frozen')
})

it('settles a newer closed Cup while an older score mutation is still unresolved', async () => {
  const owner = 'returning-winner'
  const next = weeklyCup(week + 7)
  const blocked = { state: { ...newCupLifecycle(week), writers: [
    { token: 'a'.repeat(32), week, purpose: 'score' as const },
  ] }, etag: '1' }
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, id) => id === week ? blocked : undefined)
  addResult(owner, 100)
  const newerBoard = weeklyBoardPartition(next.week, 'normal')
  const newerId = digest(JSON.stringify(['casual-cup-best', newerBoard, owner]))
  records.set(key(newerBoard, newerId), { id: newerId, kind: 'casual-cup-best', leaderboardId: newerBoard, timeMs: 200, car: next.car })
  await registerPodiumCandidate(config, owner, week, 'normal')
  await registerPodiumCandidate(config, owner, next.week, 'normal')
  const now = next.endsAt + 300000
  expect(await reconcilePodiumCandidates(config, owner, now)).toEqual({ recovered: 1, finalizingWeeks: [week], more: false })
  expect(awards.get(owner)).toMatchObject({ week: next.week })
  expect(players.get(key(owner, `cup-podium:${week}:normal`))?.status).toBe('pending')
  expect(players.get(key(owner, `cup-podium:${next.week}:normal`))?.status).toBe('settled')
  vi.mocked(readCupLifecycle).mockResolvedValue(undefined)
  expect(await reconcilePodiumCandidates(config, owner, now)).toEqual({ recovered: 1, finalizingWeeks: [], more: false })
  expect(awards.get(owner)).toMatchObject({ week })
  expect(await reconcilePodiumCandidates(config, owner, now)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
})

// The pagination scenarios span both storage epochs. Supply synthetic legacy
// selections and dedicated settlement evidence independently; pagination must
// still rotate blocked candidates and preserve the 25-candidate budget.
function syntheticHistoricalSelections() {
  vi.mocked(resolveCupConfiguration).mockImplementation(async (_config, id) => ({
    schemaVersion: 1, source: 'bundled', snapshot: weeklyCup(id), revision: cupSnapshotRevision(weeklyCup(id)),
  }))
}

it('bounds settlement work to 25 candidates and explicitly reports remaining work', async () => {
  syntheticHistoricalSelections()
  const owner = 'many-cups'
  for (let index = 0; index < 26; index++) {
    await registerPodiumCandidate(config, owner, week + index * 7, 'normal')
  }
  const now = weeklyCup(week + 25 * 7).endsAt + 300000
  expect(await reconcilePodiumCandidates(config, owner, now)).toEqual({ recovered: 0, finalizingWeeks: [], more: true })
  expect([...players.values()].filter(row => row.status === 'pending')).toHaveLength(1)
  expect(await reconcilePodiumCandidates(config, owner, now)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
})


it('rotates 25 blocked candidates so a newer eligible reward is not starved', async () => {
  syntheticHistoricalSelections()
  const owner = 'returning-player'
  const newest = week + 25 * 7
  for (let offset = 0; offset <= 25; offset++) await registerPodiumCandidate(config, owner, week + offset * 7, 'normal')
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, id) => id < newest
    ? { state: { ...newCupLifecycle(id), writers: [{ token: 'a'.repeat(32), week: id, purpose: 'score' as const }] }, etag: '1' }
    : undefined)
  const boardId = weeklyBoardPartition(newest, 'normal')
  const id = digest(JSON.stringify(['casual-cup-best', boardId, owner]))
  records.set(key(boardId, id), { id, kind: 'casual-cup-best', leaderboardId: boardId, timeMs: 200, car: weeklyCup(newest).car })
  const now = weeklyCup(newest).endsAt + 300000
  vi.mocked(claimPartitionedPlacement).mockImplementation(async (_config, ref) => {
    if (ref.week < newest) throw new CupFinalizingError()
    return { configuration: { schemaVersion: 1, source: 'published', snapshot: { ...weeklyCup(newest), scoring: VERIFIED_CUP_SCORING },
      revision: cupSnapshotRevision({ ...weeklyCup(newest), scoring: VERIFIED_CUP_SCORING }) }, frozenTimes: [200], timeMs: 200 }
  })
  const first = await reconcilePodiumCandidates(config, owner, now)
  expect(first.recovered).toBe(0)
  expect(first.finalizingWeeks).toHaveLength(25)
  expect(first.more).toBe(true)
  const second = await reconcilePodiumCandidates(config, owner, now + 60_000)
  expect(second.recovered).toBe(1)
  expect(awards.get(owner)).toMatchObject({ week: newest })
  expect(second.finalizingWeeks).toHaveLength(24)
  expect(second.more).toBe(true)
  expect(players.get(key(owner, `cup-podium:${newest}:normal`))?.status).toBe('settled')
})

it('confirms durable settlement after a lost write acknowledgement and stale ETag', async () => {
  const owner = 'concurrent-winner'
  addResult(owner, 100)
  await registerPodiumCandidate(config, owner, week, 'normal')
  candidateWrite.mockImplementationOnce(row => {
    players.set(key(owner, row.id), { ...row, _etag: 'committed' })
    throw { statusCode: 503, retryAfterInMs: 0 }
  })
  expect(await reconcilePodiumCandidates(config, owner, close)).toEqual({ recovered: 1, finalizingWeeks: [], more: false })
  expect(players.get(key(owner, `cup-podium:${week}:normal`))?.status).toBe('settled')
  expect(await reconcilePodiumCandidates(config, owner, close)).toEqual({ recovered: 0, finalizingWeeks: [], more: false })
})

it('retries a stale candidate write when the newer durable candidate is still pending', async () => {
  const owner = 'pending-race'
  addResult(owner, 100)
  await registerPodiumCandidate(config, owner, week, 'normal')
  candidateWrite.mockImplementationOnce(row => {
    players.set(key(owner, row.id), { ...row, status: 'pending', lastCheckedAt: close, _etag: 'concurrent' })
    throw { statusCode: 412 }
  })
  expect(await reconcilePodiumCandidates(config, owner, close)).toEqual({ recovered: 1, finalizingWeeks: [], more: false })
  expect(candidateWrite).toHaveBeenCalledTimes(2)
  expect(players.get(key(owner, `cup-podium:${week}:normal`))?.status).toBe('settled')
})

it('does not swallow a real candidate storage failure', async () => {
  const owner = 'unavailable'
  addResult(owner, 100)
  await registerPodiumCandidate(config, owner, week, 'normal')
  candidateWrite.mockImplementationOnce(() => { throw { statusCode: 400 } })
  await expect(reconcilePodiumCandidates(config, owner, close)).rejects.toMatchObject({ stage: 'settlement' })
  expect(players.get(key(owner, `cup-podium:${week}:normal`))?.status).toBe('pending')
})


it('keeps natural Cup closure pending until its immutable standings are committed', async () => {
  const cup = weeklyCup(week)
  const identity = { week, revision: cupSnapshotRevision(cup), endsAt: cup.endsAt }
  addResult('first', 200)
  vi.mocked(readCupLifecycle).mockResolvedValue({ state: { ...newCupLifecycle(week), finalization: identity }, etag: 'pending' })
  await expect(settlePodium(config, 'first', week, 'normal', close)).rejects.toThrow('finalized')
  expect(awards.size).toBe(0)
  expect(standingsQueries).not.toHaveBeenCalled()

  vi.mocked(readCupLifecycle).mockResolvedValue({
    state: { ...newCupLifecycle(week), finalization: { ...identity, frozenTimes: [100, 200, 200, 300] } },
    etag: 'closed',
  })
  await settlePodium(config, 'first', week, 'normal', close)
  expect(awards.get('first')).toMatchObject({ rank: 2, entrants: 4 })
  expect(standingsQueries).not.toHaveBeenCalled()
})

it('fails closed when the finalized Cup revision differs from the selected manifest', async () => {
  const cup = weeklyCup(week)
  addResult('first', 100)
  vi.mocked(readCupLifecycle).mockResolvedValue({
    state: { ...newCupLifecycle(week), finalization: { week, revision: digest('wrong revision'), endsAt: cup.endsAt, frozenTimes: [100] } },
    etag: 'closed',
  })
  await expect(settlePodium(config, 'first', week, 'normal', close)).rejects.toThrow('Finalized Cup revision differs')
  expect(awards.size).toBe(0)
  expect(standingsQueries).not.toHaveBeenCalled()
})


it('never falls back to live ranking when a verified Cup has no final snapshot', async () => {
  const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
  const revision = cupSnapshotRevision(snapshot)
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot, revision, _etag: '1' })
  addResult('first', 100)
  await expect(settlePodium(config, 'first', week, 'normal', close)).rejects.toThrow('finalized')
  expect(awards.size).toBe(0)
  expect(standingsQueries).not.toHaveBeenCalled()
})


it('does not award a podium for a retired attempt that never published a score', async () => {
  const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
  const revision = cupSnapshotRevision(snapshot)
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot, revision, _etag: '1' })
  vi.mocked(readCupLifecycle).mockResolvedValue({
    state: { ...newCupLifecycle(week), finalization: { week, revision, endsAt: snapshot.endsAt, frozenTimes: [100] } }, etag: 'closed',
  })
  const id = digest(JSON.stringify(['casual-cup-best', board, 'retired']))
  records.set(key(board, id), { id, leaderboardId: board, kind: 'official-cup-retired' })
  await expect(settlePodium(config, 'retired', week, 'normal', close)).resolves.toBeNull()
  expect(awards.size).toBe(0)
  expect(standingsQueries).not.toHaveBeenCalled()
})

it('uses the existing placement reward rules under the dedicated owner fence', async () => {
  const next = FIRST_PARTITIONED_CUP_WEEK
  const snapshot = { ...weeklyCup(next), scoring: VERIFIED_CUP_SCORING }
  const ref = { userId: '111', week: next }
  const now = snapshot.endsAt + 300000
  vi.mocked(claimPartitionedPlacement).mockResolvedValue({ configuration: { schemaVersion: 1, source: 'published', snapshot,
    revision: cupSnapshotRevision(snapshot) }, frozenTimes: [100, 200, 200, 300], timeMs: 200 })
  await expect(settlePodium(config, ref.userId, next, 'normal', now)).resolves.toBe(`${snapshot.car}:s1-legendary`)
  expect(cupOwnerRewardFence).toHaveBeenCalledWith(config, ref)
  expect(awards.get(ref.userId)).toMatchObject({ week: next, rank: 2, entrants: 4 })
  expect(standingsQueries).not.toHaveBeenCalled()
  expect(changeProgress).not.toHaveBeenCalled()
})

it('settles the amended dedicated Cup skin without changing its certified revision', async () => {
  const next = FIRST_PARTITIONED_CUP_WEEK
  const snapshot = { ...weeklyCup(next), car: 'green' as const, scoring: VERIFIED_CUP_SCORING, extraReward: undefined, reward: 'green:world-cup-racer', podiumReward: podiumOutfit('green') }
  const revision = cupSnapshotRevision(snapshot)
  const configuration = { schemaVersion: 1 as const, source: 'published' as const, snapshot, revision,
    rewardOverride: { skinId: 'green:monster-truck' as const, topRank: 3 as const } }
  vi.mocked(claimPartitionedPlacement).mockResolvedValue({ configuration, frozenTimes: [100, 200, 300, 400], timeMs: 100 })
  await settlePodium(config, '111', next, 'normal', snapshot.endsAt + 300000)
  expect(grants.has('111:green:monster-truck')).toBe(true)
  expect(awards.get('111')).toMatchObject({ cupRevision: revision })
  vi.mocked(claimPartitionedPlacement).mockResolvedValue({ configuration: { ...configuration, rewardOverride: null },
    frozenTimes: [100, 200, 300, 400], timeMs: 200 })
  await settlePodium(config, '222', next, 'normal', snapshot.endsAt + 300000)
  expect(grants.has('222:green:monster-truck')).toBe(false)
})

it('settles only the pinned Studio skin revision at or above its configured podium cutoff', async () => {
  const next = FIRST_PARTITIONED_CUP_WEEK
  const skinId = `studio:red:firebird@${'a'.repeat(64)}` as const
  const snapshot = { ...weeklyCup(next), car: 'red' as const, scoring: VERIFIED_CUP_SCORING, extraReward: undefined, reward: 'red:world-cup-racer', podiumReward: podiumOutfit('red') }
  const configuration = { schemaVersion: 1 as const, source: 'published' as const, snapshot, revision: cupSnapshotRevision(snapshot),
    rewardOverride: { skinId, topRank: 1 as const } }
  for (const timeMs of [100, 200]) {
    vi.mocked(claimPartitionedPlacement).mockResolvedValue({ configuration, frozenTimes: [100, 200, 300, 400], timeMs })
    await settlePodium(config, String(timeMs), next, 'normal', snapshot.endsAt + 300000)
  }
  expect(grants.has(`100:${skinId}`)).toBe(true)
  expect(grants.has(`200:${skinId}`)).toBe(false)
})

it('denies guest settlement without mutating awards', async () => {
  vi.mocked(resolveAccountKind).mockResolvedValueOnce('guest')
  await expect(settlePodium(config, 'first', week, 'normal', close)).rejects.toMatchObject({ status: 403 })
  expect(awards.size).toBe(0)
})
