import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { HttpError } from '../../src/http/httpError.js'
import { HTTP_STATUS } from '../../src/http/httpStatus.js'
import { logBackendException } from '../../src/infrastructure/backendException.js'
import { readRehearsal } from '../../src/progression/rehearsalStore.js'
import { ReplayProofRejected } from '../../src/verification/replayErrors.js'
import { VerifierUnavailable } from '../../src/verification/verifierFailure.js'
import { rehearsalCupSelection, rehearsalCupCourse } from '../../src/cups/rehearsalCupSelection.js'
import { rehearsalCupCommand } from '../../src/cups/rehearsalCupService.js'
import { rehearsalCupHandler } from '../../src/cups/rehearsalCupRoutes.js'

vi.mock('../../src/auth/auth.js', () => ({ gamePrincipal: async () => ({ userId: '111', kind: 'registered' }) }))
vi.mock('../../src/progression/rehearsalOwner.js', () => ({ requireRehearsalOwner: vi.fn() }))
vi.mock('../../src/progression/rehearsalStore.js', () => ({ readRehearsal: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/backendException.js', () => ({ logBackendException: vi.fn() }))
vi.mock('../../src/cups/rehearsalCupSelection.js', () => ({
  rehearsalCupWeek: () => 20815, rehearsalCupSelection: vi.fn(), rehearsalCupCourse: vi.fn(),
}))
vi.mock('../../src/cups/rehearsalCupService.js', () => ({ rehearsalCupCommand: vi.fn() }))

const context = {} as InvocationContext
const revision = 'a'.repeat(64)
function request(method: string): HttpRequest {
  return { method, params: { runId: 'run' }, headers: new Headers(), query: new URLSearchParams(),
    text: async () => JSON.stringify({ protocol: 1, action: 'read', week: 20815, revision }) } as unknown as HttpRequest
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
})
afterEach(() => { vi.unstubAllEnvs() })

it.each(['selection', 'course'] as const)('rejects %s when the run closes while reading content', async resource => {
  vi.mocked(readRehearsal).mockResolvedValueOnce({} as never)
    .mockRejectedValueOnce(new HttpError(HTTP_STATUS.conflict, 'Rehearsal ended.'))
  vi.mocked(rehearsalCupSelection).mockResolvedValue({} as never)
  vi.mocked(rehearsalCupCourse).mockResolvedValue({} as never)
  const result = await rehearsalCupHandler(resource)(request('GET'), context)
  expect(result.status).toBe(HTTP_STATUS.conflict)
  expect(readRehearsal).toHaveBeenCalledTimes(2)
})

it('rejects an attempt response if the run closed during command processing', async () => {
  vi.mocked(rehearsalCupCommand).mockResolvedValue({ protocol: 1, attempt: null })
  vi.mocked(readRehearsal).mockRejectedValue(new HttpError(HTTP_STATUS.conflict, 'Rehearsal ended.'))
  const result = await rehearsalCupHandler('attempt')(request('POST'), context)
  expect(result.status).toBe(HTTP_STATUS.conflict)
  expect(readRehearsal).toHaveBeenCalledWith(expect.anything(), '111', 'run', expect.any(Number))
})

it('logs a verifier outage while preserving the rehearsal response', async () => {
  const error = new VerifierUnavailable('workerTimeout')
  vi.mocked(rehearsalCupCommand).mockRejectedValueOnce(error)

  expect(await rehearsalCupHandler('attempt')(request('POST'), context)).toMatchObject({
    status: HTTP_STATUS.serviceUnavailable, jsonBody: { error: 'Race verification temporarily unavailable.' },
  })
  expect(logBackendException).toHaveBeenCalledExactlyOnceWith(context, 'Rehearsal Cup unavailable', error)
})

it('returns definitive rehearsal proof rejections without logging an outage', async () => {
  vi.mocked(rehearsalCupCommand).mockRejectedValueOnce(new ReplayProofRejected('Invalid replay controls.'))

  expect(await rehearsalCupHandler('attempt')(request('POST'), context)).toMatchObject({
    status: HTTP_STATUS.badRequest, jsonBody: { error: 'Invalid replay controls.' },
  })
  expect(logBackendException).not.toHaveBeenCalled()
})
