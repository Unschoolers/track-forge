import { beforeEach, expect, it, vi } from 'vitest'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING, type CupSnapshot } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { newCupLifecycle, reserveCupWriter } from '../../../../src/domain/race/cupLifecycle.js'
import { FIRST_PARTITIONED_CUP_WEEK, cupPartitionId } from '../../src/cups/cupStorageLocation.js'
import { createCupRepository } from '../../src/cups/cupPartitionRepository.js'
import { commitPartitionedCupMutation, initializePartitionedCupSchedule, readPartitionedCupGate } from '../../src/cups/cupPartitionSchedule.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { changeCupLifecycle, readCupLifecycle, readLegacyCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const config = {} as ApiConfig
const week = FIRST_PARTITIONED_CUP_WEEK
const cupId = cupPartitionId(week)
const snapshot: CupSnapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
const effectiveWindow = { startsAt: Date.parse('2026-12-21T00:00:00Z'), endsAt: Date.parse('2026-12-28T00:00:00Z') }
const now = Date.parse('2026-12-17T16:00:00Z')
const read = vi.fn()
const item = vi.fn()
const batch = vi.fn()
type Row = { id: string; cupId: string; _etag: string; [key: string]: unknown }
type Operation = { operationType: 'Create' | 'Replace' | 'Delete'; id?: string; ifMatch?: string; resourceBody?: Row }
const rows = new Map<string, Row>()
let version = 0

beforeEach(() => {
  vi.resetAllMocks()
  rows.clear()
  version = 0
  item.mockImplementation((id: string, partition: string) => ({
    read: (options: unknown) => read(id, partition, options),
  }))
  read.mockImplementation(async (id: string) => {
    const resource = rows.get(id)
    return resource ? { resource: structuredClone(resource), statusCode: 200, headers: { 'x-ms-session-token': String(version) } } : { statusCode: 404 }
  })
  batch.mockImplementation(async (operations: Operation[], partition: string) => {
    expect(partition).toBe(cupId)
    const conflict = operations.find(op => op.operationType === 'Create'
      ? rows.has(requireFixture(op.resourceBody).id) : rows.get(requireFixture(op.id))?._etag !== op.ifMatch)
    if (conflict) return { result: operations.map(op => ({ statusCode: op === conflict ? (op.operationType === 'Create' ? 409 : 412) : 424 })) }
    for (const op of operations) {
      if (op.operationType === 'Delete') rows.delete(requireFixture(op.id))
      else {
        const document = requireFixture(op.resourceBody)
        rows.set(document.id, { ...document, _etag: String(++version) })
      }
    }
    return { result: operations.map(op => ({ statusCode: op.operationType === 'Create' ? 201 : 200 })) }
  })
  vi.mocked(cosmosContainer).mockReturnValue({ item, items: { batch } } as unknown as ReturnType<typeof cosmosContainer>)
})

it('initializes a verified selection, immutable revision and effective gate atomically in cups', async () => {
  const manifest = await initializePartitionedCupSchedule(config, snapshot, effectiveWindow, now)
  expect(batch).toHaveBeenCalledTimes(1)
  expect(rows.get('manifest')).toMatchObject(JSON.parse(JSON.stringify({ ...manifest, cupId })))
  expect(rows.get(`revision:${manifest.revision}`)).toMatchObject({ revision: manifest.revision, cupId })
  expect(rows.get('lifecycle-v1')).toMatchObject({ revision: manifest.revision, effectiveWindow, state: newCupLifecycle(week), cupId })
  await expect(readCupManifest(config, week)).resolves.toMatchObject(manifest)
  expect(read).toHaveBeenLastCalledWith('lifecycle-v1', cupId, { sessionToken: String(version) })
  expect(await readCupLifecycle(config, week)).toMatchObject({ state: newCupLifecycle(week) })
  expect(vi.mocked(cosmosContainer).mock.calls.every(([, name]) => name === 'cups')).toBe(true)
  await expect(initializePartitionedCupSchedule(config, { ...snapshot, title: 'Different Cup' }, effectiveWindow, now)).rejects.toMatchObject({ status: 409 })
  expect(rows.size).toBe(3)
  expect(rows.get('manifest')).toMatchObject(JSON.parse(JSON.stringify(manifest)))
})

it('never initializes a started effective week or a nonverified selection', async () => {
  await expect(initializePartitionedCupSchedule(config, snapshot, effectiveWindow, effectiveWindow.startsAt - 300_000)).rejects.toMatchObject({ status: 409 })
  await expect(initializePartitionedCupSchedule(config, weeklyCup(week), effectiveWindow, now)).rejects.toMatchObject({ status: 409 })
  expect(batch).not.toHaveBeenCalled()
})

it('rejects a stale gate CAS atomically without leaving participant data behind', async () => {
  await initializePartitionedCupSchedule(config, snapshot, effectiveWindow, now)
  const repository = createCupRepository(config, week)
  const observed = requireFixture(await readPartitionedCupGate(repository, week))
  const state = requireFixture(reserveCupWriter(observed.document.state, { token: 'a'.repeat(32), week, purpose: 'score' }))
  const participant = { id: 'participant:one', kind: 'participant' }
  await expect(commitPartitionedCupMutation(repository, observed, state, [{ kind: 'create', document: participant }])).resolves.toBe(true)
  const staleParticipant = { id: 'participant:two', kind: 'participant' }
  await expect(commitPartitionedCupMutation(repository, observed, state, [{ kind: 'create', document: staleParticipant }])).resolves.toBe(false)
  expect(rows.has(participant.id)).toBe(true)
  expect(rows.has(staleParticipant.id)).toBe(false)
  expect(() => commitPartitionedCupMutation(repository, observed, state, [{ kind: 'delete', id: 'manifest', etag: 'x' }])).toThrow('cannot modify')
})

it('fails closed on a missing or mismatched selection gate and never falls back to inbox', async () => {
  await expect(readCupManifest(config, week)).resolves.toBeUndefined()
  await initializePartitionedCupSchedule(config, snapshot, effectiveWindow, now)
  rows.delete('lifecycle-v1')
  await expect(readCupManifest(config, week)).rejects.toThrow('selection and gate disagree')
  expect(vi.mocked(cosmosContainer).mock.calls.every(([, name]) => name === 'cups')).toBe(true)
})

it('leaves legacy writes fenced, preserves explicit legacy migration reads and does not weaken Strong requests', async () => {
  await expect(changeCupLifecycle(config, week, state => state)).rejects.toMatchObject({ status: 409 })
  await expect(readCupLifecycle(config, week, 'Strong')).rejects.toMatchObject({ status: 409 })
  await expect(readCupManifest(config, week, 'Strong')).rejects.toMatchObject({ status: 409 })
  expect(cosmosContainer).not.toHaveBeenCalled()
  await expect(readLegacyCupLifecycle(config, week)).resolves.toBeUndefined()
  expect(cosmosContainer).toHaveBeenCalledWith(config, 'inbox')
  expect(batch).not.toHaveBeenCalled()
})
