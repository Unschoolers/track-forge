import type { HttpRequest, InvocationContext } from '@azure/functions'
import { beforeEach, expect, it, vi } from 'vitest'
import { publishedBundledRacerRigHandler, publishedUploadedRacerRigHandler } from '../../src/admin/publicRacerRigRoutes.js'
import { hashRigBytes } from '../../src/admin/racerRigArchive.js'
import { readPublishedRacerRig } from '../../src/admin/racerRigStore.js'
import { releasedLegendaryArtwork } from '../../src/admin/racerStore.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ readStudio: vi.fn() }))
vi.mock('../../src/admin/racerRigStore.js', () => ({ readPublishedRacerRig: vi.fn() }))
vi.mock('../../src/admin/racerStore.js', () => ({ releasedLegendaryArtwork: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
const bytes = Buffer.from('wheelrig archive')
const sourceKey = 'src/assets/avatars/s1-blue-legendary.webp'
const sourceSha256 = 'a'.repeat(64)
const revision = 'b'.repeat(64)
const req = (key = sourceKey, hash = sourceSha256) => ({
  query: new URLSearchParams({ key, sourceSha256: hash }),
}) as unknown as HttpRequest
const upload = { params: { id: 'racer-one', revision } } as unknown as HttpRequest

beforeEach(() => vi.resetAllMocks())

it('serves the exact published ZIP with short-lived public caching', async () => {
  vi.mocked(readPublishedRacerRig).mockResolvedValueOnce(bytes.toString('base64'))
  const result = await publishedBundledRacerRigHandler(req(), context)
  expect(readPublishedRacerRig).toHaveBeenCalledWith({ key: sourceKey, sourceSha256 })
  expect(result).toMatchObject({
    status: 200, body: bytes, headers: {
      'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'X-Racer-Rig-Source-Key',
      'Content-Type': 'application/zip', 'X-Racer-Rig-Source-Key': sourceKey,
    },
  })
  expect(result.jsonBody).toBeUndefined()
})

it('rejects arbitrary upload keys, Common images, invalid SHA and duplicate selectors before accessing storage', async () => {
  const invalid = [
    req(`upload:custom@${revision}`),
    req('src/assets/avatars/s1-blue.webp'),
    req('src/assets/art/not-a-racer-legendary.webp'),
    req(sourceKey, 'wrong'),
  ]
  const duplicate = req()
  duplicate.query.append('key', sourceKey)
  for (const request of [...invalid, duplicate]) {
    expect(await publishedBundledRacerRigHandler(request, context)).toMatchObject({ status: 400 })
  }
  expect(readPublishedRacerRig).not.toHaveBeenCalled()
})

it('does not serve an uploaded rig unless the exact racer revision has been released', async () => {
  vi.mocked(releasedLegendaryArtwork).mockRejectedValue(new HttpError(404, 'Artwork not found.'))
  expect(await publishedUploadedRacerRigHandler(upload, context)).toMatchObject({
    status: 404, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
  })
  expect(releasedLegendaryArtwork).toHaveBeenCalledWith('racer-one', revision)
  expect(readPublishedRacerRig).not.toHaveBeenCalled()
})

it('resolves the uploaded asset revision and artwork hash on the server, not from client-supplied identity', async () => {
  const ref = { id: 'art-one', revision: 'c'.repeat(64) }
  const original = Buffer.from('original image')
  vi.mocked(releasedLegendaryArtwork).mockResolvedValue({ ref, dataUrl: `data:image/webp;base64,${original.toString('base64')}` })
  vi.mocked(readPublishedRacerRig).mockResolvedValue(bytes.toString('base64'))
  const key = `upload:${ref.id}@${ref.revision}`
  expect(await publishedUploadedRacerRigHandler(upload, context)).toMatchObject({
    status: 200, body: bytes, headers: { 'X-Racer-Rig-Source-Key': key },
  })
  expect(readPublishedRacerRig).toHaveBeenCalledWith({ key, sourceSha256: hashRigBytes(original) })
})

it('returns an uncached absence so a later published rig can appear', async () => {
  expect(await publishedBundledRacerRigHandler(req(), context)).toMatchObject({ status: 404, headers: { 'Cache-Control': 'no-store' } })
  vi.mocked(readPublishedRacerRig).mockResolvedValue(bytes.toString('base64'))
  expect(await publishedBundledRacerRigHandler(req(), context)).toMatchObject({ status: 200, body: bytes })
})

it('reports unavailable storage without revealing internal data', async () => {
  vi.mocked(readPublishedRacerRig).mockRejectedValue(new Error('database details'))
  expect(await publishedBundledRacerRigHandler(req(), context)).toMatchObject({
    status: 503, jsonBody: { error: 'Published racer rig unavailable.' },
  })
  expect(context.error).toHaveBeenCalled()
})
