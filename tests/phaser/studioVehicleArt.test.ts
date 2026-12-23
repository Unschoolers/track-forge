import { afterEach, expect, it, vi } from 'vitest'
import type { StudioContent } from '@/domain/contentStudio/catalog'
import { studioSkinId } from '@/domain/progression/vehicleSkinId'
import { registerStudioVehicleArt, seasonalVehicleBitmap, vehicleArtworkDescriptor, vehicleBitmapUrl, vehicleSkinBounds, vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { resolveVehicleLightAnchors } from '@/presentation/vehicleArtwork'
import { createPaintedVehicleBitmap, registerPaintSource } from '@/presentation/vehiclePaintArt'

vi.mock('@/presentation/vehiclePaintArt', () => ({
  createPaintedVehicleBitmap: vi.fn(() => ({ toDataURL: () => 'factory' })),
  registerPaintSource: vi.fn(),
}))

const content = {
  id: 'red:firebird', label: 'Firebird', kind: 'vehicle-skin', rarity: 'Legendary', car: 'red',
  artwork: { type: 'upload', dataUrl: 'original', width: 300, height: 100, paintMask: 'mask' },
  lights: { headlights: [{ x: 19, y: 3 }, { x: 19, y: -3 }], taillights: [{ x: -18, y: 3 }, { x: -18, y: -3 }] },
} as const satisfies StudioContent

class FakeImage {
  naturalWidth = 300
  naturalHeight = 100
  onload?: () => void
  private url = ''
  get src() { return this.url }
  set src(value: string) { this.url = value; this.onload?.() }
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('shares the masked factory skin, bounds and lamp positions across race and garage for one revision only', async () => {
  vi.stubGlobal('Image', FakeImage)
  const skin = studioSkinId(content.id, '1'.repeat(64))
  const other = studioSkinId(content.id, '2'.repeat(64))
  expect(vehicleSkinUrl('red', skin)).toBe(vehicleBitmapUrl('red'))
  await registerStudioVehicleArt(skin, content)
  await registerStudioVehicleArt(skin, content)
  expect(createPaintedVehicleBitmap).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ src: 'original' }), { car: 'red', paint: 'red', finish: 'matte' }, { paintMask: expect.objectContaining({ src: 'mask' }) })
  expect(registerPaintSource).toHaveBeenCalledWith(seasonalVehicleBitmap(skin)?.bitmap, expect.objectContaining({ src: 'original' }), expect.objectContaining({ src: 'mask' }))
  expect(vehicleArtworkDescriptor('red', skin)).toMatchObject({
    kind: 'studio', skin, pixels: [300, 100], paintable: true, normal: undefined,
    paintSource: { src: 'original' }, paintMask: { src: 'mask' },
  })
  expect(vehicleArtworkDescriptor('green', skin)).toMatchObject({ kind: 'stock', skin: undefined, paintable: true })
  expect(vehicleSkinUrl('red', skin)).toBe('factory')
  expect(vehicleSkinBounds('red', skin)).toMatchObject({ width: 45, height: 15 })
  expect(resolveVehicleLightAnchors('red', skin)).toEqual(content.lights)
  expect(vehicleSkinUrl('green', skin)).toBe(vehicleBitmapUrl('green'))
  expect(seasonalVehicleBitmap(other)).toBeUndefined()
})

it('preserves the green factory color for masked Rally skins after the paint slot swap', async () => {
  vi.stubGlobal('Image', FakeImage)
  const green = { ...content, id: 'green:firebird', car: 'green' } as const
  const skin = studioSkinId(green.id, '4'.repeat(64))
  await registerStudioVehicleArt(skin, green)
  expect(createPaintedVehicleBitmap).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ src: 'original' }), { car: 'green', paint: 'black', finish: 'matte' }, { paintMask: expect.objectContaining({ src: 'mask' }) })
})

it('never publishes a partially decoded or mismatched Studio revision to the renderer', async () => {
  vi.stubGlobal('Image', FakeImage)
  const skin = studioSkinId(content.id, '3'.repeat(64))
  await expect(registerStudioVehicleArt(skin, { ...content, car: 'blue' })).rejects.toThrow(/Mismatched/)
  await expect(registerStudioVehicleArt(skin, { ...content, artwork: { ...content.artwork, width: 99 } })).rejects.toThrow(/dimensions/)
  expect(seasonalVehicleBitmap(skin)).toBeUndefined()
})
