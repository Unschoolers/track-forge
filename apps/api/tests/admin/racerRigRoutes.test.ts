import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminRacerRigHandler } from '../../src/admin/racerRigRoutes.js'
import { publishRacerRig, publishRacerRigArchive, readRacerRig, readRacerRigStatuses, saveRacerRig } from '../../src/admin/racerRigStore.js'
import { HttpError } from '../../src/http/http.js'
import { MAX_RIG_BODY_CHARS } from '../../src/admin/racerRigArchive.js'
import { changeRigLifecycle, studioRigUsage } from '../../src/admin/studioArtworkLifecycle.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async original => ({ ...(await original<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('../../src/admin/racerRigStore.js', () => ({ publishRacerRig: vi.fn(), publishRacerRigArchive: vi.fn(), readRacerRig: vi.fn(), readRacerRigStatuses: vi.fn(), saveRacerRig: vi.fn() }))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ readStudio: vi.fn() }))
vi.mock('../../src/admin/studioArtworkLifecycle.js', () => ({ changeRigLifecycle: vi.fn(), studioRigUsage: vi.fn() }))
const context = { error: vi.fn() } as unknown as InvocationContext
const identity = { key: 'src/assets/avatars/s1-blue-legendary.webp', sourceSha256: 'a'.repeat(64) }
const revision = 'b'.repeat(64)
const record = { ...identity, revision, state: 'draft' as const, updatedAt: 1 }
const request = (body: unknown, origin = ADMIN_ORIGIN, method = 'POST') => ({
  method, headers: new Headers({ origin }), query: new URLSearchParams(), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest
afterEach(() => vi.clearAllMocks())

it('requires owner and exact admin origin for all reads and writes', async () => {
  expect(await adminRacerRigHandler(request({ action: 'read', ...identity }, 'https://other.example'), context)).toMatchObject({ status: 403 })
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminRacerRigHandler(request({ action: 'publish', ...identity, archive: 'x', expectedRevision: null }), context)).toMatchObject({ status: 403 })
  expect(publishRacerRigArchive).not.toHaveBeenCalled()
  expect(readRacerRig).not.toHaveBeenCalled()
  const status = { action: 'status', keys: [identity.key] }
  expect(await adminRacerRigHandler(request(status, 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminRacerRigHandler(request(status), context)).toMatchObject({ status: 403 })
  expect(readRacerRigStatuses).not.toHaveBeenCalled()
})

it('allows only exact read, save, publish contracts; no public or implicit publication action', async () => {
  expect(await adminRacerRigHandler(request({ action: 'read', ...identity }), context)).toMatchObject({ status: 200, jsonBody: { record: null } })
  vi.mocked(readRacerRig).mockResolvedValue({ ...record, archive: 'YQ==' })
  expect(await adminRacerRigHandler(request({ action: 'read', ...identity }), context)).toMatchObject({ status: 200, jsonBody: { record: { ...record, archive: 'YQ==' } } })
  vi.mocked(saveRacerRig).mockResolvedValue(record)
  expect(await adminRacerRigHandler(request({ action: 'save', ...identity, archive: 'YQ==', expectedRevision: null }), context)).toMatchObject({ status: 200, jsonBody: { record } })
  expect(saveRacerRig).toHaveBeenCalledWith(identity, 'YQ==', null)
  expect(publishRacerRig).not.toHaveBeenCalled()
  vi.mocked(publishRacerRig).mockResolvedValue({ ...record, state: 'published', publishedRevision: revision })
  expect(await adminRacerRigHandler(request({ action: 'publish', ...identity, revision }), context)).toMatchObject({ status: 200, jsonBody: { record: { state: 'published', publishedRevision: revision } } })
  expect(publishRacerRig).toHaveBeenCalledWith(identity, revision)
  expect(await adminRacerRigHandler(request({ action: 'read', ...identity, extra: true }), context)).toMatchObject({ status: 400 })
})

it('bounds the request and rejects unknown artwork before touching cloud storage', async () => {
  const oversized = request({ action: 'publish', ...identity, archive: 'A'.repeat(MAX_RIG_BODY_CHARS), expectedRevision: null })
  expect(await adminRacerRigHandler(oversized, context)).toMatchObject({ status: 413 })
  expect(await adminRacerRigHandler(request({ action: 'read', ...identity, key: 'src/assets/elsewhere.png' }), context)).toMatchObject({ status: 400 })
  expect(readRacerRig).not.toHaveBeenCalled()
  expect(publishRacerRigArchive).not.toHaveBeenCalled()
})

it('sends an exact archive publication to the store without saving a database draft', async () => {
  const body = { action: 'publish', ...identity, archive: 'YQ==', expectedRevision: null }
  expect(await adminRacerRigHandler(request({ ...body, revision }), context)).toMatchObject({ status: 400 })
  expect(await adminRacerRigHandler(request({ action: 'publish', ...identity, archive: 'YQ==' }), context)).toMatchObject({ status: 400 })
  expect(publishRacerRigArchive).not.toHaveBeenCalled()
  vi.mocked(publishRacerRigArchive).mockResolvedValue({ ...record, state: 'published', publishedRevision: revision })
  expect(await adminRacerRigHandler(request(body), context)).toMatchObject({ status: 200, jsonBody: { record: { state: 'published', publishedRevision: revision } } })
  expect(publishRacerRigArchive).toHaveBeenCalledWith(identity, 'YQ==', null)
  expect(saveRacerRig).not.toHaveBeenCalled()
  expect(publishRacerRig).not.toHaveBeenCalled()
})

it('returns owner gallery metadata only for the exact status request contract', async () => {
  const published = { ...record, state: 'published' as const, publishedRevision: revision }
  vi.mocked(readRacerRigStatuses).mockResolvedValue([published])
  const body = { action: 'status', keys: [identity.key] }
  expect(await adminRacerRigHandler(request({ ...body, archive: 'YQ==' }), context)).toMatchObject({ status: 400 })
  expect(readRacerRigStatuses).not.toHaveBeenCalled()
  expect(await adminRacerRigHandler(request(body), context)).toMatchObject({ status: 200, jsonBody: { records: [published] } })
  expect(readRacerRigStatuses).toHaveBeenCalledExactlyOnceWith(body.keys)
  expect(readRacerRig).not.toHaveBeenCalled()
  expect(saveRacerRig).not.toHaveBeenCalled()
  expect(publishRacerRigArchive).not.toHaveBeenCalled()
})

it('requires the owner and exact expected revision for rig lifecycle mutations', async () => {
  const action = { action: 'archive', ...identity, expectedRevision: revision }
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminRacerRigHandler(request(action), context)).toMatchObject({ status: 403 })
  expect(await adminRacerRigHandler(request({ ...action, revision }), context)).toMatchObject({ status: 400 })
  expect(changeRigLifecycle).not.toHaveBeenCalled()
  vi.mocked(changeRigLifecycle).mockResolvedValueOnce({ ...record, lifecycle: 'archived' })
  expect(await adminRacerRigHandler(request(action), context)).toMatchObject({ status: 200, jsonBody: { record: { lifecycle: 'archived' } } })
  expect(changeRigLifecycle).toHaveBeenCalledExactlyOnceWith(identity, revision, 'archive')
  await adminRacerRigHandler(request({ action: 'usage', ...identity }), context)
  expect(studioRigUsage).toHaveBeenCalledExactlyOnceWith(identity)
})
