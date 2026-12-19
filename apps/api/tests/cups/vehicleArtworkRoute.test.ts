import type { HttpRequest, InvocationContext } from '@azure/functions'
import { expect, it, vi } from 'vitest'
import { studioSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { vehicleArtworkHandler } from '../../src/cups/vehicleArtworkRoute.js'

const read = vi.hoisted(() => vi.fn())
vi.mock('../../src/admin/contentStudioStore.js', () => ({ readStudio: read }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
const revision = 'f'.repeat(64)
const id = 'red:custom'
const content = { id, kind: 'vehicle-skin', car: 'red', artwork: { type: 'upload' } }
function request(key = studioSkinId(id, revision) as string) {
  return vehicleArtworkHandler({ query: new URLSearchParams({ skin: key }) } as HttpRequest, { error: vi.fn() } as unknown as InvocationContext)
}

it('serves the exact published upload without admin record metadata', async () => {
  read.mockResolvedValueOnce({ state: 'published', content, revision, updatedAt: 123 })
  const result = await request()
  expect(read).toHaveBeenCalledWith(id, revision)
  expect(result.jsonBody).toEqual(content)
  expect(result.headers).toMatchObject({ 'Cache-Control': expect.stringContaining('immutable') })
})

it('does not expose drafts, other content types, mismatched cars or unversioned assets', async () => {
  expect((await request(id)).status).toBe(400)
  for (const record of [{ state: 'draft', content }, { state: 'published', content: { ...content, car: 'blue' } },
    { state: 'published', content: { ...content, kind: 'avatar' } }]) {
    read.mockResolvedValueOnce(record)
    expect((await request()).status).toBe(404)
  }
})
