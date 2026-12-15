import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../../src/auth/auth.js'
import { isFeatureLabOwner } from '../../src/admin/adminIdentity.js'
import { readCupDraft } from '../../src/admin/cups/adminCupDrafts.js'
import { cupPracticeHandler } from '../../src/cups/cupPracticeRoutes.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ isFeatureLabOwner: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../src/admin/cups/adminCupDrafts.js', () => ({ readCupDraft: vi.fn() }))
vi.mock('../../src/admin/cups/adminCupPublicationPreview.js', () => ({ previewCupPublication: vi.fn(), privatePracticeCourse: vi.fn() }))
vi.mock('../../src/admin/cups/adminCupPracticeReceipt.js', () => ({ recordCupPracticeReceipt: vi.fn(), readCupPracticeReceipt: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
function request(method = 'POST') {
  return { method, headers: new Headers(), text: async () => JSON.stringify({ action: 'prepare', id: 'a'.repeat(64) }) } as unknown as HttpRequest
}
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(gameUser).mockResolvedValue('111')
  vi.mocked(isFeatureLabOwner).mockReturnValue(false)
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('does not read private drafts for an authenticated non-owner', async () => {
  expect((await cupPracticeHandler(request(), context)).status).toBe(403)
  expect(isFeatureLabOwner).toHaveBeenCalledWith('111')
  expect(readCupDraft).not.toHaveBeenCalled()
})
it('rejects GET and disabled cloud access without inspecting drafts', async () => {
  expect((await cupPracticeHandler(request('GET'), context)).status).toBe(405)
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await cupPracticeHandler(request(), context)).status).toBe(503)
  expect(readCupDraft).not.toHaveBeenCalled()
})
