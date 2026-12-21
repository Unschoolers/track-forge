import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { publishedCupRacerArtwork } from '../../src/admin/racerStore.js'
import { activeCupWeek } from '../../src/cups/cupEffectiveSchedule.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { cupRacerPreviewHandler } from '../../src/cups/cupRacerPreviewRoutes.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/racerStore.js', () => ({ publishedCupRacerArtwork: vi.fn() }))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))

const ref = { id: 'precision-driver', label: 'Precision Driver', revision: 'b'.repeat(64), avatar: { car: 'red', rarity: 'Common' } }
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (week: string, slot: string, id = ref.id, revision = ref.revision) => ({ params: { week, slot, id, revision } }) as unknown as HttpRequest

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(activeCupWeek).mockResolvedValue(WEEKLY_CUP_START)
  vi.mocked(readCupManifest).mockResolvedValue({ racerReward: ref } as never)
  vi.mocked(publishedCupRacerArtwork).mockResolvedValue('data:image/webp;base64,YQ==')
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

it('serves only artwork selected by the available Cup', async () => {
  const result = await cupRacerPreviewHandler(request(String(WEEKLY_CUP_START), 'legendary'), context)
  expect(result.status).toBe(200)
  expect(publishedCupRacerArtwork).toHaveBeenCalledWith(ref, 'legendary')
})

it('rejects future weeks, invalid slots and unselected Cups', async () => {
  expect((await cupRacerPreviewHandler(request(String(WEEKLY_CUP_START + 7), 'common'), context)).status).toBe(404)
  expect((await cupRacerPreviewHandler(request(String(WEEKLY_CUP_START), 'unknown'), context)).status).toBe(404)
  expect((await cupRacerPreviewHandler(request(String(WEEKLY_CUP_START), 'scenes'), context)).status).toBe(404)
  expect((await cupRacerPreviewHandler(request('bad', 'common'), context)).status).toBe(400)
  expect((await cupRacerPreviewHandler(request(String(WEEKLY_CUP_START), 'common', 'other'), context)).status).toBe(404)
  expect((await cupRacerPreviewHandler(request(String(WEEKLY_CUP_START), 'common', ref.id, 'a'.repeat(64)), context)).status).toBe(404)
  vi.mocked(readCupManifest).mockResolvedValueOnce(undefined)
  expect((await cupRacerPreviewHandler(request(String(WEEKLY_CUP_START), 'common'), context)).status).toBe(404)
  expect(publishedCupRacerArtwork).not.toHaveBeenCalled()
})
