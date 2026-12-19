import { seasonalFeatureRegistry } from '@/domain/progression/seasonalFeatureRegistry'
import { afterEach, expect, it, vi } from 'vitest'
import { studioSkinId, vehicleSkinDefinition } from '@/domain/progression/vehicleSkins'
import { loadStudioSkin } from '@/application/progression/loadStudioSkin'

const register = vi.hoisted(() => vi.fn())
vi.mock('@/presentation/vehicleBitmapArt', () => ({ registerStudioVehicleArt: register }))
const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='
const content = { kind: 'vehicle-skin', car: 'red', id: 'red:comet', rarity: 'Legendary', label: 'Comet',
  artwork: { type: 'upload', dataUrl, width: 2, height: 1, paintMask: dataUrl } }
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('shares one exact-revision request across previews and passes the paint mask to the renderer', async () => {
  const id = studioSkinId(content.id, 'a'.repeat(64))
  const fetch = vi.fn().mockResolvedValue(Response.json(content))
  vi.stubGlobal('fetch', fetch)
  await Promise.all([loadStudioSkin(id), loadStudioSkin(id), loadStudioSkin('yellow:vintage')])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0]?.[0]).toContain(encodeURIComponent(id))
  expect(register).toHaveBeenCalledWith(id, content)
  expect(vehicleSkinDefinition(id)).toEqual({ car: 'red', label: 'Comet' })
  expect(seasonalFeatureRegistry().find(feature => feature.id === id)).toMatchObject({ kind: "vehicle-skin", gifting: "not-giftable" })
})

it('rejects a mismatched body before registration and permits a retry', async () => {
  const id = studioSkinId(content.id, 'b'.repeat(64))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ ...content, id: 'red:other' })).mockResolvedValueOnce(Response.json(content)))
  await expect(loadStudioSkin(id)).rejects.toThrow('Unexpected vehicle artwork')
  expect(register).not.toHaveBeenCalled()
  await loadStudioSkin(id)
  expect(register).toHaveBeenCalledWith(id, content)
})
