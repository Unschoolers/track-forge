import { beforeEach, expect, it, vi } from 'vitest'
import { canPrepareActiveReplacement } from '../../../src/admin/cups/adminCupDraftRoutes.js'
import { historicalCupManifest } from '../../../src/cups/historicalCupManifest.js'
import { readCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import { weeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))

const config = {} as ApiConfig
const now = Date.UTC(2026, 11, 15)
const week = weeklyCupId(now)
const draft = { date: '2026-12-14' }
const manifest = { ...historicalCupManifest(week), _etag: '1' }
beforeEach(() => { vi.resetAllMocks() })

it('requires a stored open current manifest rather than trusting a request date', async () => {
  vi.mocked(readCupManifest).mockResolvedValue(undefined)
  await expect(canPrepareActiveReplacement(config, draft, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockResolvedValue({ ...manifest, admission: 'locked' })
  await expect(canPrepareActiveReplacement(config, draft, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockResolvedValue({ ...manifest, admission: 'open' })
  expect(await canPrepareActiveReplacement(config, draft, now)).toBe(true)
})

it('leaves non-current drafts to ordinary date validation without reading the manifest', async () => {
  expect(await canPrepareActiveReplacement(config, { date: '2026-12-21' }, now)).toBe(false)
  expect(await canPrepareActiveReplacement(config, { date: '2026-12-07' }, now)).toBe(false)
  expect(readCupManifest).not.toHaveBeenCalled()
})
