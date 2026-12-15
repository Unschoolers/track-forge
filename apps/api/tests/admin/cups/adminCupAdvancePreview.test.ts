import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../../src/domain/race/cupLeaderboard.js'
import { previewEarlyCupAdvance } from '../../../src/admin/cups/adminCupAdvancePreview.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../../src/cups/historicalCupManifest.js'
import { readCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'

vi.mock('../../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const now = week * 86400000 + 86400000
const snapshot = { ...weeklyCup(week + 7), title: 'Green Monster' }
const next = { ...historicalCupManifest(week + 7), snapshot, revision: cupSnapshotRevision(snapshot), admission: 'open' as const, _etag: '1' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readCupManifest).mockImplementation(async (_config, id) => id === week + 7 ? next : undefined)
})

it('previews the legacy Cup closure and the exact published next Cup without changing either', async () => {
  expect(await previewEarlyCupAdvance(config, now)).toMatchObject({
    previousTitle: weeklyCup(week).title, nextTitle: snapshot.title, rewards: 'normal-podium',
    plan: { previous: { week, revision: cupSnapshotRevision(weeklyCup(week)), endsAt: now },
      next: { week: week + 7, revision: next.revision, startsAt: now, endsAt: snapshot.endsAt } },
  })
  expect(readCupManifest).toHaveBeenCalledTimes(2)
})

it('requires an already published open successor and refuses an already closed current Cup', async () => {
  vi.mocked(readCupManifest).mockResolvedValue(undefined)
  await expect(previewEarlyCupAdvance(config, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockImplementation(async (_config, id) => id === week ? { ...historicalCupManifest(week), _etag: '1' } : next)
  await expect(previewEarlyCupAdvance(config, now)).rejects.toMatchObject({ status: 409 })
})

it('does not treat a storage outage as a legacy fallback', async () => {
  vi.mocked(readCupManifest).mockRejectedValueOnce(new Error('Database unavailable'))
  await expect(previewEarlyCupAdvance(config, now)).rejects.toThrow('Database unavailable')
})
