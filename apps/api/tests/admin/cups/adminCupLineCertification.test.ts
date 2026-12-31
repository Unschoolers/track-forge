import { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ADMIN_ORIGIN, authorizeModerator, configuredAdminOwner } from '../../../src/admin/adminIdentity.js'
import { adminCupDraftHandler } from '../../../src/admin/cups/adminCupDraftRoutes.js'
import { readCupDraft, type CupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { resumePracticeCertification, startPracticeCertification, submitPracticeCertification } from '../../../src/cups/cupPracticeProof.js'
import { HttpError } from '../../../src/http/http.js'
import { getConfig } from '../../../src/infrastructure/config.js'

vi.mock('../../../src/admin/adminIdentity.js', () => ({
  ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: vi.fn(), configuredAdminOwner: vi.fn(),
}))
vi.mock('../../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../../src/infrastructure/backendException.js', () => ({ logBackendException: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../../src/cups/automaticCupSchedule.js', () => ({ initializeAutomaticCup: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupPracticeReceipt.js', () => ({ readCupPracticeReceipt: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupPublicationActions.js', () => ({ adminPublicationReadiness: vi.fn(), mutateCupPublication: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupPublicationPreview.js', () => ({ privatePracticeCourse: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupDraftMetadata.js', () => ({ editCupDraftMetadata: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupCoursePreviews.js', () => ({ adminCupCoursePreviews: vi.fn() }))
vi.mock('../../../src/cups/cupPartitionSchedule.js', () => ({ editScheduledCupReward: vi.fn() }))
vi.mock('../../../src/cups/cupRacerRewardEdit.js', () => ({ editCupRacerReward: vi.fn(), replaceCupLegendaryArtwork: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupTrackCatalog.js', () => ({ cupTrackCatalog: vi.fn() }))
vi.mock('../../../src/admin/cups/adminCupDrafts.js', () => ({
  MAX_CUP_DRAFT_BYTES: 1_500_000, deleteCupDraft: vi.fn(), draftSummary: vi.fn(), listCupDrafts: vi.fn(),
  prepareCupDraft: vi.fn(), readCupDraft: vi.fn(), saveCupDraft: vi.fn(),
}))
vi.mock('../../../src/cups/cupPracticeProof.js', () => ({
  startPracticeCertification: vi.fn(), submitPracticeCertification: vi.fn(), resumePracticeCertification: vi.fn(),
}))

const id = 'a'.repeat(64)
const owner = { subject: '123', audience: 'admin-client' }
const config = { cosmosEndpoint: 'https://cloud.example/', databaseId: 'trackforge-prod', googleClientId: 'game-client' }
const now = Date.UTC(2026, 11, 31)
const draft: CupDraft = {
  id, userId: 'admin-cup-drafts-v1', kind: 'admin-cup-draft', state: 'draft', ttl: -1, createdAt: now,
  definition: { id: 'winter', title: 'Winter Cup', date: '2027-01-04', car: 'blue', kind: 'special', trackIds: ['official-one', 'official-two'] },
  tracks: [{ name: 'First', content: 'first', revision: 'b'.repeat(64) }, { name: 'Second', content: 'second', revision: 'c'.repeat(64) }],
}
const sessionId = '11111111-1111-4111-8111-111111111111'
const issued = {
  status: 'issued' as const,
  session: { sessionId, issuedAt: now, expiresAt: now + 900_000, physicsVersion: 'd'.repeat(64), trackId: 'e'.repeat(64),
    revision: 'f'.repeat(64), setup: { seed: 1, car: 'blue' as const, laps: 1 } },
}
const context = new InvocationContext()

function request(body: Record<string, unknown>, origin = ADMIN_ORIGIN) {
  return new HttpRequest({ url: 'https://example.test/api/admin/cup-drafts', method: 'POST', headers: { origin }, body: { string: JSON.stringify(body) } })
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.mocked(configuredAdminOwner).mockReturnValue(owner)
  vi.mocked(authorizeModerator).mockResolvedValue(undefined)
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(readCupDraft).mockResolvedValue(draft)
})
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks() })

it('does not inspect or issue a proof without the existing admin authorization and exact origin', async () => {
  const body = { action: 'line-start', id, round: 0 }
  expect((await adminCupDraftHandler(request(body, 'https://other.example'), context)).status).toBe(403)
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Administrator access required.'))
  expect((await adminCupDraftHandler(request(body), context)).status).toBe(403)
  expect(readCupDraft).not.toHaveBeenCalled()
  expect(startPracticeCertification).not.toHaveBeenCalled()
})

it('binds issuance to the configured owner, exact stored draft and round while preserving a current issued session', async () => {
  vi.mocked(startPracticeCertification).mockResolvedValue(issued)
  const result = await adminCupDraftHandler(request({ action: 'line-start', id, round: 1, userId: '999', setup: { laps: 10 } }), context)
  expect(result).toMatchObject({ status: 200, jsonBody: issued })
  expect(readCupDraft).toHaveBeenCalledWith(config, id)
  expect(startPracticeCertification).toHaveBeenCalledWith(config, draft, owner.subject, now, { roundIndex: 1, source: 'studio' })
  expect(submitPracticeCertification).not.toHaveBeenCalled()
})

it('validates exact round bounds and draft identities before issuance', async () => {
  for (const round of [undefined, -1, 0.5, 2, '0']) {
    expect((await adminCupDraftHandler(request({ action: 'line-start', id, round }), context)).status).toBe(400)
  }
  expect((await adminCupDraftHandler(request({ action: 'line-start', id: 'bad', round: 0 }), context)).status).toBe(400)
  expect(startPracticeCertification).not.toHaveBeenCalled()
})

it('forwards only the owner-bound session reference and raw inputs, keeping pending and verified replies intact', async () => {
  const raw = JSON.stringify({ version: 1, sessionId, controls: [[1, 0, 1, 0, 0]] })
  vi.mocked(submitPracticeCertification).mockResolvedValueOnce({ status: 'pending' })
  const result = await adminCupDraftHandler(request({ action: 'line-submit', id, sessionId, raw, userId: '999', timeMicros: 1 }), context)
  expect(result).toMatchObject({ status: 202, jsonBody: { status: 'pending' } })
  expect(submitPracticeCertification).toHaveBeenCalledWith(config, { userId: owner.subject, draftId: id, sessionId }, raw, now, 'studio')

  const verified = { status: 'verified' as const, timeMicros: 42_000, proofHash: 'f'.repeat(64), physicsVersion: 'd'.repeat(64) }
  vi.mocked(resumePracticeCertification).mockResolvedValueOnce(verified)
  expect(await adminCupDraftHandler(request({ action: 'line-resume', id, round: 1 }), context)).toMatchObject({ status: 200, jsonBody: verified })
  expect(resumePracticeCertification).toHaveBeenCalledWith(config, owner.subject, id, 1)
  vi.mocked(resumePracticeCertification).mockResolvedValueOnce(null)
  expect(await adminCupDraftHandler(request({ action: 'line-resume', id, round: 1 }), context)).toMatchObject({ status: 200, body: 'null' })
})

it('propagates the existing proof conflicts and never starts a replacement to work around them', async () => {
  vi.mocked(startPracticeCertification).mockRejectedValueOnce(new HttpError(409, 'An unexpired practice session is already issued.'))
  expect(await adminCupDraftHandler(request({ action: 'line-start', id, round: 0 }), context)).toMatchObject({
    status: 409, jsonBody: { error: 'An unexpired practice session is already issued.' },
  })
  expect(startPracticeCertification).toHaveBeenCalledTimes(1)
  expect((await adminCupDraftHandler(request({ action: 'line-submit', id, sessionId: null, raw: 'x' }), context)).status).toBe(400)
  expect(submitPracticeCertification).not.toHaveBeenCalled()
})
