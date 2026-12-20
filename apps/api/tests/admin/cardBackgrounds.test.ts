import type { HttpRequest, InvocationContext } from '@azure/functions'
import { beforeEach, expect, it, vi } from 'vitest'
import { readPublishedBackground, requirePublishedBackground } from '../../src/admin/cardBackgrounds.js'
import { readStudio } from '../../src/admin/contentStudioStore.js'
import { cardBackgroundHandler } from '../../src/admin/racerRoutes.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ readStudio: vi.fn() }))
const ref = { id: 'winter-room', revision: 'a'.repeat(64) }
const image = 'data:image/png;base64,YWJj'
const asset = { content: { id: ref.id, kind: 'card-background', label: 'Room', rarity: 'Common',
  artwork: { type: 'upload', width: 1, height: 1, dataUrl: image } }, state: 'published',
  revision: ref.revision, updatedAt: 1 } as const
const request = { params: ref } as unknown as HttpRequest
const context = { error: vi.fn() } as unknown as InvocationContext
beforeEach(() => { vi.resetAllMocks(); vi.mocked(readStudio).mockResolvedValue(asset) })

it('accepts bundled backgrounds without storage and verifies exact uploaded revisions', async () => {
  await requirePublishedBackground('hearth')
  await requirePublishedBackground('circuit')
  expect(readStudio).not.toHaveBeenCalled()
  await requirePublishedBackground(ref)
  expect(readStudio).toHaveBeenCalledWith(ref.id, ref.revision)
})

it('serves only published background uploads with immutable caching', async () => {
  vi.mocked(readStudio).mockResolvedValueOnce({ ...asset, state: 'draft' })
    .mockResolvedValueOnce({ ...asset, content: { ...asset.content, kind: 'avatar' } })
  expect(await cardBackgroundHandler(request, context)).toMatchObject({ status: 404 })
  expect(await cardBackgroundHandler(request, context)).toMatchObject({ status: 404 })
  expect(await cardBackgroundHandler(request, context)).toMatchObject({ status: 200, body: Buffer.from('abc'),
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' } })
})

it('rejects malformed addresses before reads and propagates corrupt storage failures', async () => {
  await expect(readPublishedBackground('../secret', ref.revision)).rejects.toMatchObject({ status: 404 })
  await expect(readPublishedBackground(ref.id, 'bad')).rejects.toMatchObject({ status: 404 })
  expect(readStudio).not.toHaveBeenCalled()
  vi.mocked(readStudio).mockRejectedValueOnce(new Error('Invalid content studio record.'))
  expect(await cardBackgroundHandler(request, context)).toMatchObject({ status: 503 })
})
