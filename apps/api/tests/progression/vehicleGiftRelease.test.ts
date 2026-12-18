import { beforeEach, expect, it, vi } from 'vitest'
import { VINTAGE_SKIN_ID, MONSTER_TRUCK_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { WEEKLY_CUP_START, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { closedCupCandidateWeek } from '../../src/cups/cupEffectiveSchedule.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { requireVehicleGiftRelease } from '../../src/progression/vehicleGiftRelease.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ closedCupCandidateWeek: vi.fn() }))
vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))

const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 7
const manifest = { ...historicalCupManifest(week), _etag: 'manifest' }
const now = manifest.snapshot.endsAt + PODIUM_SETTLEMENT_GRACE_MS

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  vi.mocked(closedCupCandidateWeek).mockResolvedValue(week)
})

it('allows an archived matching legacy reward only after the settlement window', async () => {
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now)).resolves.toBe(manifest.revision)
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now - 1)).rejects.toMatchObject({ status: 409 })
  await expect(requireVehicleGiftRelease(config, MONSTER_TRUCK_SKIN_ID, week, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(closedCupCandidateWeek).mockResolvedValue(week - 7)
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now)).rejects.toMatchObject({ status: 409 })
})

it('requires matching finalized history for a non-archived selection and fails closed when missing', async () => {
  vi.mocked(readCupManifest).mockResolvedValue({ ...manifest, admission: 'locked' })
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now)).rejects.toMatchObject({ status: 409 })
  const state = { ...newCupLifecycle(week), finalization: { week, revision: manifest.revision, endsAt: manifest.snapshot.endsAt, frozenTimes: [] } }
  vi.mocked(readCupLifecycle).mockResolvedValue({ state, etag: 'lifecycle' })
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now)).resolves.toBe(manifest.revision)
  vi.mocked(readCupLifecycle).mockResolvedValue({ state: { ...state, finalization: { ...state.finalization, revision: 'b'.repeat(64) } }, etag: 'lifecycle' })
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockResolvedValue(undefined)
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now)).rejects.toMatchObject({ status: 409 })
})

it('accepts frozen early closure only for the exact completed manifest beyond grace', async () => {
  vi.mocked(readCupManifest).mockResolvedValue({ ...manifest, admission: 'locked' })
  const endsAt = manifest.snapshot.endsAt - 60_000
  const state = { ...newCupLifecycle(week), committed: {
    token: 'c'.repeat(32), frozenTimes: [],
    plan: { schemaVersion: 1 as const,
      previous: { week, revision: manifest.revision, startsAt: manifest.snapshot.startsAt, endsAt },
      next: { week: week + 7, revision: 'd'.repeat(64), startsAt: endsAt, endsAt: manifest.snapshot.endsAt + 7 * 86_400_000 },
    },
  } }
  vi.mocked(readCupLifecycle).mockResolvedValue({ state, etag: 'lifecycle' })
  const releaseAt = endsAt + PODIUM_SETTLEMENT_GRACE_MS
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, releaseAt - 1)).rejects.toMatchObject({ status: 409 })
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, releaseAt)).resolves.toBe(manifest.revision)
  const { frozenTimes: _frozen, ...pending } = state.committed
  vi.mocked(readCupLifecycle).mockResolvedValue({ state: { ...state, committed: { ...pending, verifiedPending: true } }, etag: 'lifecycle' })
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, releaseAt)).rejects.toMatchObject({ status: 409 })
})

it('does not release a removed vehicle prize even after the Cup closes', async () => {
  vi.mocked(readCupManifest).mockResolvedValue({ ...manifest, rewardOverride: null })
  await expect(requireVehicleGiftRelease(config, VINTAGE_SKIN_ID, week, now)).rejects.toMatchObject({ status: 409 })
})
