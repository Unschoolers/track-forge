import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../../src/auth/auth.js'
import { isCupPracticeOwner } from '../../src/admin/adminIdentity.js'
import { listCupDrafts, readCupDraft } from '../../src/admin/cups/adminCupDrafts.js'
import { cupPracticeHandler } from '../../src/cups/cupPracticeRoutes.js'
import { resumePracticeCertification } from '../../src/cups/cupPracticeProof.js'
import { VerifierUnavailable } from '../../src/verification/verifierFailure.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ isCupPracticeOwner: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../src/admin/cups/adminCupDrafts.js', () => ({ listCupDrafts: vi.fn(), readCupDraft: vi.fn() }))
vi.mock('../../src/admin/cups/adminCupPublicationPreview.js', () => ({ previewCupPublication: vi.fn(), privatePracticeCourse: vi.fn() }))
vi.mock('../../src/admin/cups/adminCupPracticeReceipt.js', () => ({ recordCupPracticeReceipt: vi.fn(), readCupPracticeReceipt: vi.fn() }))

vi.mock('../../src/cups/cupPracticeProof.js', () => ({ resumePracticeCertification: vi.fn(), startPracticeCertification: vi.fn(), submitPracticeCertification: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
function request(method = 'POST', action = 'prepare') {
  return { method, headers: new Headers(), text: async () => JSON.stringify({ action, id: 'a'.repeat(64) }) } as unknown as HttpRequest
}
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(gameUser).mockResolvedValue('111')
  vi.mocked(isCupPracticeOwner).mockReturnValue(false)
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('does not read private drafts for an authenticated non-owner', async () => {
  expect((await cupPracticeHandler(request(), context)).status).toBe(403)
  expect(isCupPracticeOwner).toHaveBeenCalledWith('111')
  expect(readCupDraft).not.toHaveBeenCalled()
})
it('rejects GET and disabled cloud access without inspecting drafts', async () => {
  expect((await cupPracticeHandler(request('GET'), context)).status).toBe(405)
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await cupPracticeHandler(request(), context)).status).toBe(503)
  expect(readCupDraft).not.toHaveBeenCalled()
})

it('lists only draft metadata for the authenticated owner', async () => {
  vi.mocked(isCupPracticeOwner).mockReturnValue(true)
  const id = 'a'.repeat(64)
  vi.mocked(listCupDrafts).mockResolvedValue([{
    id, state: 'draft', definition: { id: 'winter', title: 'Winter', date: '2027-01-04', kind: 'standard', car: 'blue', trackIds: ['circuit'] },
    createdAt: 0, tracks: [{ name: 'Circuit', revision: id }],
  }, {
    id: 'b'.repeat(64), state: 'draft', definition: { id: 'mixed', title: 'Mixed', date: '2027-01-04', kind: 'standard',
      car: 'red', trackIds: ['circuit', 'drift'], scoring: 'verified-mixed-v1',
      calibration: { raceMicros: 30_000_000, driftPoints: 500, driftSeconds: 60 } },
    createdAt: 0, tracks: [{ name: 'Circuit', revision: id }, { name: 'Drift', revision: id }],
  }])
  const result = await cupPracticeHandler(request('POST', 'list'), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toEqual({ items: [{ id, title: 'Winter', date: '2027-01-04', car: 'blue', rounds: 1 }] })
  expect(readCupDraft).not.toHaveBeenCalled()
})

it('never lists private drafts for a non-owner', async () => {
  expect((await cupPracticeHandler(request('POST', 'list'), context)).status).toBe(403)
  expect(listCupDrafts).not.toHaveBeenCalled()
})

it('logs a failed private proof resume without exposing internal details to the game', async () => {
  vi.mocked(isCupPracticeOwner).mockReturnValue(true)
  vi.mocked(resumePracticeCertification).mockRejectedValue(new VerifierUnavailable('timeout'))
  expect(await cupPracticeHandler(request('POST', 'certification-resume'), context)).toMatchObject({
    status: 503, jsonBody: { error: 'Race verification temporarily unavailable.' },
  })
  expect(context.error).toHaveBeenCalledWith('Private Cup practice unavailable', expect.stringContaining('Verifier transport timed out.'))
})
