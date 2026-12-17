import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { resolveCupConfiguration } from '../../src/cups/weeklyCupResolution.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { changeCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { reserveCupAdvance, commitCupAdvance } from '../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../src/domain/race/cupEarlyAdvance.js'
import { archiveClosedLegacyCup, createFutureCupManifest, lockCupForResult, readCupManifest, renamePublishedCup, replaceOpenCupManifest, requireVerifiedCupStorage, verifiedCupStorageReady, type CupManifest } from '../../src/cups/weeklyCupManifestStore.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const cup = weeklyCup(week)
const before = cup.startsAt - 1000
const active = cup.startsAt + 1000
const changed = { ...cup, title: 'Alternate Cup' }

type Row = { id: string; userId: string; _etag?: string }
const rows = new Map<string, Row>()
const key = (id: string, partition: string) => `${partition}/${id}`
let version = 0
const replace = vi.fn()
const create = vi.fn()
const read = vi.fn()

function save(row: Row) {
  rows.set(key(row.id, row.userId), structuredClone({ ...row, _etag: String(++version) }))
}

beforeEach(() => {
  rows.clear()
  version = 0
  vi.clearAllMocks()
  create.mockImplementation(async (row: Row) => {
    if (rows.has(key(row.id, row.userId))) throw { code: 409 }
    save(row)
    return {}
  })
  replace.mockImplementation(async (row: Row, options: { accessCondition: { condition: string } }) => {
    if (rows.get(key(row.id, row.userId))?._etag !== options.accessCondition.condition) throw { code: 412 }
    save(row)
    return {}
  })
  read.mockImplementation(async (id: string, partition: string) => {
    const resource = rows.get(key(id, partition))
    return resource ? { statusCode: 200, resource: structuredClone(resource) } : { statusCode: 404, resource: undefined }
  })
  vi.mocked(cosmosContainer).mockReturnValue({
    items: { create },
    item: (id: string, partition: string) => ({
      read: () => read(id, partition),
      replace,
    }),
  } as unknown as ReturnType<typeof cosmosContainer>)
})

it('initializes only future weeks and never overwrites a manifest on duplicate creation', async () => {
  await expect(createFutureCupManifest(config, cup, active)).rejects.toMatchObject({ status: 409 })
  expect(create).not.toHaveBeenCalled()
  const original = await createFutureCupManifest(config, cup, before)
  expect(await readCupManifest(config, week)).toMatchObject(original)
  await expect(createFutureCupManifest(config, changed, before)).rejects.toMatchObject({ status: 409 })
  expect(await readCupManifest(config, week)).toMatchObject(original)
})

it('replaces an unlocked active Cup, retains the original revision and rejects stale scores', async () => {
  const original = await createFutureCupManifest(config, cup, before)
  const updated = await replaceOpenCupManifest(config, original.revision, changed, active)
  expect(updated.revision).not.toBe(original.revision)
  expect(rows.get(key(`revision:${original.revision}`, original.userId))).toMatchObject({ snapshot: cup })
  await expect(lockCupForResult(config, week, original.revision, active)).rejects.toMatchObject({ status: 409 })
  await lockCupForResult(config, week, updated.revision, active)
  expect(await readCupManifest(config, week)).toMatchObject({ revision: updated.revision, admission: 'locked' })
  await lockCupForResult(config, week, updated.revision, active)
  await expect(replaceOpenCupManifest(config, updated.revision, cup, active)).rejects.toMatchObject({ status: 409 })
})

it('serializes a simultaneous first score and admin replacement using the same ETag', async () => {
  const original = await createFutureCupManifest(config, cup, before)
  const results = await Promise.allSettled([
    lockCupForResult(config, week, original.revision, active),
    replaceOpenCupManifest(config, original.revision, changed, active),
  ])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const row = await readCupManifest(config, week)
  if (results[0]?.status === 'fulfilled') {
    expect(row).toMatchObject({ revision: original.revision, admission: 'locked' })
  } else {
    expect(row).toMatchObject({ snapshot: changed, admission: 'open' })
  }
})

it('preserves completed history, rejects inactive score admission and never auto-creates an absent active week', async () => {
  const history = historicalCupManifest(week - 7)
  save(history)
  expect(await readCupManifest(config, week - 7)).toMatchObject(history)
  await expect(replaceOpenCupManifest(config, history.revision, history.snapshot, active)).rejects.toMatchObject({ status: 409 })
  await expect(lockCupForResult(config, week - 7, history.revision, active)).rejects.toMatchObject({ status: 409 })
  await expect(lockCupForResult(config, week, 'a'.repeat(64), active)).rejects.toMatchObject({ status: 409 })
  expect(create).not.toHaveBeenCalled()
  expect(replace).not.toHaveBeenCalled()
})

it('fails closed when the persisted revision does not match its snapshot', async () => {
  const original = await createFutureCupManifest(config, cup, before)
  const corrupted: CupManifest = { ...original, snapshot: changed }
  save(corrupted)
  replace.mockClear()
  await expect(readCupManifest(config, week)).rejects.toThrow('Invalid stored Cup manifest')
  await expect(lockCupForResult(config, week, original.revision, active)).rejects.toThrow('Invalid stored Cup manifest')
  expect(replace).not.toHaveBeenCalled()
})

it('resolves an absent legacy manifest when Cosmos returns a 404 response instead of throwing', async () => {
  expect(await readCupManifest(config, week)).toBeUndefined()
  expect(await resolveCupConfiguration(config, week)).toMatchObject({ source: 'bundled', snapshot: cup })
  expect(create).not.toHaveBeenCalled()
  expect(replace).not.toHaveBeenCalled()
})

it('still handles a thrown 404 without masking malformed success or storage failures', async () => {
  read.mockRejectedValueOnce({ code: 404 })
  await expect(readCupManifest(config, week)).resolves.toBeUndefined()
  read.mockResolvedValueOnce({ statusCode: 200, resource: undefined })
  await expect(resolveCupConfiguration(config, week)).rejects.toThrow('Missing Cup manifest resource.')
  const denied = { statusCode: 403 }
  read.mockRejectedValueOnce(denied)
  await expect(resolveCupConfiguration(config, week)).rejects.toBe(denied)
  expect(create).not.toHaveBeenCalled()
})

it('archives only closed legacy weeks and preserves the authoritative existing manifest', async () => {
  await expect(archiveClosedLegacyCup(config, week, active)).rejects.toMatchObject({ status: 409 })
  expect(create).not.toHaveBeenCalled()
  const archived = await archiveClosedLegacyCup(config, week - 7, active)
  expect(archived).toMatchObject(historicalCupManifest(week - 7))
  expect(await archiveClosedLegacyCup(config, week - 7, active)).toEqual(archived)
  const managed = await createFutureCupManifest(config, changed, before)
  replace.mockClear()
  expect(await archiveClosedLegacyCup(config, week, cup.endsAt)).toMatchObject(managed)
  expect(replace).not.toHaveBeenCalled()
})

it('preserves a concurrent winner during closed legacy archival and propagates storage failures', async () => {
  const history = historicalCupManifest(week - 7)
  create.mockImplementationOnce(async () => { save(history); throw { code: 409 } })
  await expect(archiveClosedLegacyCup(config, week - 7, active)).resolves.toMatchObject(history)
  read.mockRejectedValueOnce({ code: 403 })
  await expect(archiveClosedLegacyCup(config, week - 14, active)).rejects.toEqual({ code: 403 })
})

it('blocks replacement of an advanced successor even before its first result', async () => {
  const selected = await createFutureCupManifest(config, cup, before)
  const previous = historicalCupManifest(week - 7)
  const plan = requireFixture(planEarlyCupAdvance(previous, selected, before))
  const token = 'a'.repeat(32)
  await changeCupLifecycle(config, week - 7, state => reserveCupAdvance(state, token))
  await changeCupLifecycle(config, week - 7, state => commitCupAdvance(state, token, plan))
  await expect(replaceOpenCupManifest(config, selected.revision, changed, before)).rejects.toMatchObject({ status: 409 })
  expect(await readCupManifest(config, week)).toMatchObject(selected)
})

it('renames a locked published Cup without changing its revision, admission, snapshot or practice history', async () => {
  const original = await createFutureCupManifest(config, cup, before)
  await lockCupForResult(config, week, original.revision, active)
  const body = { week, revision: original.revision, expectedTitle: cup.title, title: 'Green Monster' }
  const renamed = await renamePublishedCup(config, body)
  expect(renamed).toMatchObject({ snapshot: cup, revision: original.revision, admission: 'locked', displayTitle: body.title })
  expect(await resolveCupConfiguration(config, week)).toMatchObject({ snapshot: cup, revision: original.revision, displayTitle: body.title })
  expect(rows.get(key(`revision:${original.revision}`, original.userId))).toMatchObject({ snapshot: cup })
  await expect(renamePublishedCup(config, { ...body, title: 'Stale edit' })).rejects.toMatchObject({ status: 409 })
  await expect(renamePublishedCup(config, { ...body, expectedTitle: body.title, title: '  ' })).rejects.toMatchObject({ status: 400 })
  await expect(renamePublishedCup(config, { ...body, revision: 'a'.repeat(64) })).rejects.toMatchObject({ status: 409 })
  await lockCupForResult(config, week, original.revision, active)
  expect(await readCupManifest(config, week)).toMatchObject({ displayTitle: body.title })
})


it('prevents the legacy manifest writer from activating or downgrading verified scoring', async () => {
  const snapshot = { ...cup, scoring: VERIFIED_CUP_SCORING }
  await expect(createFutureCupManifest(config, snapshot, before)).rejects.toMatchObject({ status: 409 })
  expect(create).not.toHaveBeenCalled()
  const original = await createFutureCupManifest(config, cup, before)
  await expect(replaceOpenCupManifest(config, original.revision, snapshot, active)).rejects.toMatchObject({ status: 409 })
  const verified: CupManifest = { ...original, snapshot, revision: cupSnapshotRevision(snapshot) }
  save(verified)
  replace.mockClear()
  await expect(replaceOpenCupManifest(config, verified.revision, cup, active)).rejects.toMatchObject({ status: 409 })
  expect(replace).not.toHaveBeenCalled()
  expect(await readCupManifest(config, week)).toMatchObject(verified)
})

it('blocks verified publication when Cosmos rejects Strong but propagates unrelated failures', async () => {
  const unsupported = Object.assign(new Error('ConsistencyLevel Strong specified in the request is invalid when service is configured with consistency level Session.'), { code: 400 })
  read.mockRejectedValueOnce(unsupported)
  await expect(verifiedCupStorageReady(config, week)).resolves.toBe(false)
  read.mockRejectedValueOnce(unsupported)
  await expect(requireVerifiedCupStorage(config, week)).rejects.toMatchObject({ status: 409 })
  read.mockRejectedValueOnce({ code: 400, message: 'Unrelated malformed request.' })
  await expect(verifiedCupStorageReady(config, week)).rejects.toMatchObject({ code: 400 })
  await expect(verifiedCupStorageReady(config, week)).resolves.toBe(true)
  expect(create).not.toHaveBeenCalled()
})

it('fences all legacy manifest creation, replacement, archival and admission at the immutable epoch', async () => {
  const future = weeklyCup(FIRST_PARTITIONED_CUP_WEEK)
  const revision = cupSnapshotRevision(future)
  await expect(createFutureCupManifest(config, future, future.startsAt - 1000)).rejects.toMatchObject({ status: 409 })
  await expect(replaceOpenCupManifest(config, revision, future, future.startsAt - 1000)).rejects.toMatchObject({ status: 409 })
  await expect(lockCupForResult(config, future.week, revision, future.startsAt)).rejects.toMatchObject({ status: 409 })
  await expect(archiveClosedLegacyCup(config, future.week, future.endsAt)).rejects.toMatchObject({ status: 409 })
  await expect(renamePublishedCup(config, { week: future.week, revision, expectedTitle: future.title, title: 'New title' })).rejects.toMatchObject({ status: 409 })
  await expect(verifiedCupStorageReady(config, future.week)).resolves.toBe(false)
  expect(read).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
  expect(replace).not.toHaveBeenCalled()
})
