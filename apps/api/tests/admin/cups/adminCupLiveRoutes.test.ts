import { testContext, testRequest } from '../../httpScenario.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { recordAdminAction } from '../../../src/admin/adminActionHistory.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../../src/admin/adminIdentity.js'
import { adminCupDraftHandler } from '../../../src/admin/cups/adminCupDraftRoutes.js'
import { adminPublicationReadiness, mutateCupPublication } from '../../../src/admin/cups/adminCupPublicationActions.js'
import { initializeAutomaticCup } from '../../../src/cups/automaticCupSchedule.js'
import { HttpError } from '../../../src/http/http.js'
import { adminCupCoursePreviews } from '../../../src/admin/cups/adminCupCoursePreviews.js'
import { cupTrackCatalog } from '../../../src/admin/cups/adminCupTrackCatalog.js'
import { editCupRacerReward, replaceCupLegendaryArtwork } from '../../../src/cups/cupRacerRewardEdit.js'
import { openManifest } from '../../../src/cups/cupManifestRecord.js'
import { WEEKLY_CUP_START, weeklyCup } from '../../../../../src/domain/race/cupLeaderboard.js'

vi.mock('../../../src/admin/adminActionHistory.js', () => ({ recordAdminAction: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://admin.example', authorizeModerator: vi.fn() }))
vi.mock('../../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../../src/admin/cups/adminCupCoursePreviews.js', () => ({ adminCupCoursePreviews: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupTrackCatalog.js', () => ({ cupTrackCatalog: vi.fn() }))
vi.mock('../../../src/cups/automaticCupSchedule.js', () => ({ initializeAutomaticCup: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupPublicationActions.js', () => ({ adminPublicationReadiness: vi.fn(), mutateCupPublication: vi.fn() }))
vi.mock('../../../src/cups/cupRacerRewardEdit.js', () => ({ editCupRacerReward: vi.fn(), replaceCupLegendaryArtwork: vi.fn() }))

const context = testContext()
const publication = { action: 'publish', id: 'a'.repeat(64) }
const cancellation = { action: 'cancel-scheduled', week: 20820, revision: 'b'.repeat(64) }
function request(body: Record<string, unknown>, origin = ADMIN_ORIGIN) {
  return testRequest('POST', { headers: { origin }, json: body })
}

beforeEach(() => { vi.mocked(authorizeModerator).mockResolvedValue(undefined) })
afterEach(() => vi.resetAllMocks())

it('never reaches live mutations for a disallowed origin or non-owner', async () => {
  expect((await adminCupDraftHandler(request(publication, 'https://other.example'), context)).status).toBe(403)
  vi.mocked(authorizeModerator).mockRejectedValue(new HttpError(403, 'Administrator access required.'))
  expect((await adminCupDraftHandler(request(publication), context)).status).toBe(403)
  expect((await adminCupDraftHandler(request(cancellation), context)).status).toBe(403)
  expect((await adminCupDraftHandler(request({ action: 'initialize-automatic' }), context)).status).toBe(403)
  expect(initializeAutomaticCup).not.toHaveBeenCalled()
  expect(mutateCupPublication).not.toHaveBeenCalled()
  expect(adminPublicationReadiness).not.toHaveBeenCalled()
})

it('dispatches exact owner publish and cancel commands and propagates conditional conflicts', async () => {
  vi.mocked(mutateCupPublication).mockResolvedValueOnce({ revision: 'b'.repeat(64), week: 20820, title: 'Cup' })
    .mockRejectedValueOnce(new HttpError(409, 'Cup changed.'))
  expect((await adminCupDraftHandler(request(publication), context)).status).toBe(200)
  expect((await adminCupDraftHandler(request(cancellation), context)).status).toBe(409)
  expect(mutateCupPublication).toHaveBeenNthCalledWith(1, expect.anything(), publication)
  expect(mutateCupPublication).toHaveBeenNthCalledWith(2, expect.anything(), cancellation)
})


it('keeps both catalog actions inside the owner-only draft authorization boundary', async () => {
  const list = { action: 'track-list', source: 'mine' }
  const select = { action: 'track-select', source: 'community', id: 'a'.repeat(64), key: 'b'.repeat(64) }
  vi.mocked(cupTrackCatalog).mockResolvedValue({ items: [] })
  expect((await adminCupDraftHandler(request(list, 'https://other.example'), context)).status).toBe(403)
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Administrator access required.'))
  expect((await adminCupDraftHandler(request(select), context)).status).toBe(403)
  expect(cupTrackCatalog).not.toHaveBeenCalled()
  expect((await adminCupDraftHandler(request(list), context)).status).toBe(200)
  expect(cupTrackCatalog).toHaveBeenCalledWith(expect.anything(), list, context)
})

it('requires owner authorization before serving course previews', async () => {
  const body = { action: 'course-previews', week: 20820, revision: 'a'.repeat(64) }
  vi.mocked(adminCupCoursePreviews).mockResolvedValue({ items: [] })
  expect((await adminCupDraftHandler(request(body, 'https://other.example'), context)).status).toBe(403)
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Administrator access required.'))
  expect((await adminCupDraftHandler(request(body), context)).status).toBe(403)
  expect(adminCupCoursePreviews).not.toHaveBeenCalled()
  expect((await adminCupDraftHandler(request(body), context)).status).toBe(200)
  expect(adminCupCoursePreviews).toHaveBeenCalledWith(expect.anything(), body, expect.any(Number))
})

it('replaces exact Legendary artwork only after owner authorization', async () => {
  const manifest = openManifest(weeklyCup(WEEKLY_CUP_START))
  const racerReward = { id: 'champion', label: 'Champion', revision: 'a'.repeat(64), avatar: { car: 'yellow', rarity: 'Common' } } as const
  const body = { action: 'replace-legendary-artwork', confirmed: true, week: manifest.snapshot.week, revision: manifest.revision,
    expectedRacer: racerReward, artwork: { id: 'blue-santa', revision: 'b'.repeat(64) } }
  vi.mocked(replaceCupLegendaryArtwork).mockResolvedValue({ ...manifest, racerReward })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Administrator access required.'))
  expect((await adminCupDraftHandler(request(body), context)).status).toBe(403)
  expect(replaceCupLegendaryArtwork).not.toHaveBeenCalled()
  const result = await adminCupDraftHandler(request(body), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toEqual({ week: body.week, revision: body.revision, racerReward })
})

it('keeps the existing owner edit-racer action and null response when restoring the default racer', async () => {
  const manifest = openManifest(weeklyCup(WEEKLY_CUP_START))
  const expectedRacer = { id: 'champion', label: 'Champion', revision: 'a'.repeat(64), avatar: { car: 'yellow', rarity: 'Common' } } as const
  const body = { action: 'edit-racer-reward', confirmed: true, week: manifest.snapshot.week, revision: manifest.revision,
    expectedRacer, racerReward: null }
  vi.mocked(editCupRacerReward).mockImplementationOnce(async (_config, _body, _clock, committed) => {
    await committed?.(body.week, 'previous-etag')
    return manifest
  })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Administrator access required.'))
  expect((await adminCupDraftHandler(request(body), context)).status).toBe(403)
  expect(editCupRacerReward).not.toHaveBeenCalled()
  const result = await adminCupDraftHandler(request(body), context)
  expect(result.status).toBe(200)
  expect(editCupRacerReward).toHaveBeenCalledWith(expect.anything(), body, undefined, expect.any(Function))
  expect(recordAdminAction).toHaveBeenCalledExactlyOnceWith(context, 'cup-reward-changed', [body.week, 'previous-etag'])
  expect(result.jsonBody).toEqual({ week: body.week, revision: body.revision, racerReward: null })
})
