import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { readCupManifest, lockCupForResult } from '../../src/cups/weeklyCupManifestStore.js'
import { admitConfiguredCupResult, cupConfigurationResolver, resolveCupConfiguration } from '../../src/cups/weeklyCupResolution.js'

vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn(), lockCupForResult: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const bundled = weeklyCup(week)
const changed = { ...bundled, title: 'Alternate Cup' }
const manifest = { ...historicalCupManifest(week), snapshot: changed, revision: cupSnapshotRevision(changed),
  admission: 'open' as const, _etag: '1' }

beforeEach(() => { vi.resetAllMocks() })

it('uses the exact selected revision and refuses to resolve unrelated weeks', async () => {
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  const resolved = await resolveCupConfiguration(config, week)
  expect(resolved).toMatchObject({ source: 'published', revision: manifest.revision, snapshot: changed })
  expect(cupConfigurationResolver(resolved)(week)).toEqual(changed)
  expect(() => cupConfigurationResolver(resolved)(week + 7)).toThrow('Unexpected Cup resolution week')
})

it('preserves existing bundled and migrated historical definitions', async () => {
  const seeded = historicalCupManifest(week)
  vi.mocked(readCupManifest).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ...seeded, _etag: '1' })
  const legacy = await resolveCupConfiguration(config, week)
  expect(legacy.source).toBe('bundled')
  expect(await resolveCupConfiguration(config, week)).toEqual(legacy)
  await admitConfiguredCupResult(config, legacy, undefined, bundled.startsAt)
  expect(lockCupForResult).not.toHaveBeenCalled()
  vi.mocked(readCupManifest).mockRejectedValueOnce(new Error('Storage unavailable'))
  await expect(resolveCupConfiguration(config, week)).rejects.toThrow('Storage unavailable')
})

it('rejects stale and revisionless published results before touching the admission fence', async () => {
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  const resolved = await resolveCupConfiguration(config, week)
  await expect(admitConfiguredCupResult(config, resolved, undefined, bundled.startsAt)).rejects.toMatchObject({ status: 426 })
  await expect(admitConfiguredCupResult(config, resolved, 'a'.repeat(64), bundled.startsAt)).rejects.toMatchObject({ status: 409 })
  expect(lockCupForResult).not.toHaveBeenCalled()
  await admitConfiguredCupResult(config, resolved, manifest.revision, bundled.startsAt)
  expect(lockCupForResult).toHaveBeenCalledWith(config, week, manifest.revision, bundled.startsAt)
})


it('refuses local-time publication for a verified manifest with or without the exact revision', async () => {
  const snapshot = { ...changed, scoring: VERIFIED_CUP_SCORING }
  const verified = { ...manifest, snapshot, revision: cupSnapshotRevision(snapshot) }
  vi.mocked(readCupManifest).mockResolvedValue(verified)
  const selected = await resolveCupConfiguration(config, week)
  for (const revision of [undefined, manifest.revision, verified.revision]) {
    await expect(admitConfiguredCupResult(config, selected, revision, bundled.startsAt)).rejects.toMatchObject({ status: 426 })
  }
  expect(lockCupForResult).not.toHaveBeenCalled()
})


it('rejects a stale bundled fallback when the strong admission read finds a verified selection', async () => {
  vi.mocked(readCupManifest).mockResolvedValueOnce(undefined)
  const selected = await resolveCupConfiguration(config, week)
  const snapshot = { ...changed, scoring: VERIFIED_CUP_SCORING }
  vi.mocked(readCupManifest).mockResolvedValue({ ...manifest, snapshot, revision: cupSnapshotRevision(snapshot) })
  await expect(admitConfiguredCupResult(config, selected, undefined, bundled.startsAt)).rejects.toMatchObject({ status: 426 })
  expect(readCupManifest).toHaveBeenLastCalledWith(config, week, 'current')
  expect(lockCupForResult).not.toHaveBeenCalled()
})

it('blocks unpublished new-epoch resolution and legacy result admission without a bundled fallback', async () => {
  const future = weeklyCup(FIRST_PARTITIONED_CUP_WEEK)
  const configuration = { schemaVersion: 1 as const, source: 'bundled' as const,
    revision: cupSnapshotRevision(future), snapshot: future }
  await expect(resolveCupConfiguration(config, future.week)).rejects.toMatchObject({ status: 409 })
  await expect(admitConfiguredCupResult(config, configuration, configuration.revision, future.startsAt)).rejects.toMatchObject({ status: 409 })
  expect(readCupManifest).toHaveBeenCalledExactlyOnceWith(config, future.week)
  expect(lockCupForResult).not.toHaveBeenCalled()
})

it('keeps the early-advanced current Cup on legacy storage after the boundary correction', async () => {
  const active = { ...historicalCupManifest(20808), admission: 'locked' as const, _etag: 'active' }
  vi.mocked(readCupManifest).mockResolvedValue(active)
  const selected = await resolveCupConfiguration(config, 20808)
  expect(selected).toMatchObject({ source: 'published', revision: active.revision, snapshot: active.snapshot })
  const now = Date.parse('2026-12-17T16:00:00Z')
  await admitConfiguredCupResult(config, selected, active.revision, now)
  expect(lockCupForResult).toHaveBeenCalledWith(config, 20808, active.revision, now)
})

it('resolves a verified new-epoch manifest without allowing legacy score submission', async () => {
  const week = FIRST_PARTITIONED_CUP_WEEK
  const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
  const selected = { ...historicalCupManifest(week), snapshot, revision: cupSnapshotRevision(snapshot), admission: 'open' as const, _etag: 'new' }
  vi.mocked(readCupManifest).mockResolvedValue(selected)
  const resolved = await resolveCupConfiguration(config, week)
  expect(resolved).toMatchObject({ source: 'published', snapshot, revision: selected.revision })
  await expect(admitConfiguredCupResult(config, resolved, resolved.revision, snapshot.startsAt)).rejects.toMatchObject({ status: 426 })
  expect(lockCupForResult).not.toHaveBeenCalled()
})
