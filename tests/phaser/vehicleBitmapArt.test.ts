import { BUNDLED_SKIN_IDS, studioSkinId, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { vehiclePaintSource } from '@/presentation/vehiclePaintArt'
import { describe, expect, it, vi } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { getVehicleBitmap, loadVehicleBitmapArt, vehicleBitmapBounds, vehicleBitmapUrl, SEASONAL_VEHICLE_ART, STOCK_VEHICLE_ART, seasonalVehicleBitmap, vehicleArtworkDescriptor, VEHICLE_NORMAL_MAPS, registerStudioVehicleArt } from '@/presentation/vehicleBitmapArt'
import { drawVehicleArtworkOnCanvas } from '@/presentation/vehicleArtwork'

describe('shared vehicle bitmap assets', () => {
  it('loads once and paints the exact registered bitmap in the flyover', async () => {
    const created: TestImage[] = []
    class TestImage {
      onload: (() => void) | undefined
      onerror: (() => void) | undefined
      naturalWidth = 768
      naturalHeight = 0
      url = ''
      constructor() { created.push(this) }
      get src() { return this.url }
      set src(url: string) {
        this.url = url
        if (url === 'studio-original') {
          this.naturalWidth = 300
          this.naturalHeight = 100
          this.onload?.()
          return
        }
        for (const adapter of Object.values(SEASONAL_VEHICLE_ART)) {
          if (![adapter.url, adapter.keyUrl, adapter.maskUrl].includes(url)) continue
          this.naturalHeight = adapter.pixels[1]
          this.onload?.()
          return
        }
        for (const art of Object.values(STOCK_VEHICLE_ART)) {
          if (![art.url, art.keyUrl, art.maskUrl].includes(url)) continue
          this.naturalHeight = art.pixels[1]
          this.onload?.()
          return
        }
        throw new Error('Unexpected image URL')
      }
    }
    vi.stubGlobal('Image', TestImage)
    try {
      const loading = loadVehicleBitmapArt()
      expect(loadVehicleBitmapArt()).toBe(loading)
      await loading
      expect(created).toHaveLength(CAR_IDS.length * 3 + 7)
      for (const car of CAR_IDS) {
        const factory = getVehicleBitmap(car)
        if (!factory) throw new Error('Missing stock artwork')
        const art = STOCK_VEHICLE_ART[car]
        expect(vehiclePaintSource(factory)).toMatchObject({ source: { url: art.keyUrl }, mask: { url: art.maskUrl } })
        expect(vehicleArtworkDescriptor(car)).toMatchObject({
          kind: 'stock', bitmap: factory, factoryUrl: art.url, pixels: art.pixels,
          paintSource: art.keyUrl, paintMask: art.maskUrl, paintable: true, normal: art.normal,
        })
      }
      for (const id of BUNDLED_SKIN_IDS) {
        const adapter = SEASONAL_VEHICLE_ART[id]
        const factory = adapter.bitmap()
        if (!factory) throw new Error('Missing factory artwork')
        const descriptor = vehicleArtworkDescriptor(VEHICLE_SKINS[id].car, id)
        expect(descriptor.normal).toBe(adapter.normal)
        expect(VEHICLE_NORMAL_MAPS).toContain(adapter.normal)
        if (adapter === SEASONAL_VEHICLE_ART['green:santas-sleigh']) {
          expect(descriptor.paintable).toBe(false)
          expect(vehiclePaintSource(factory)).toEqual({ source: factory, mask: undefined })
          continue
        }
        expect(vehiclePaintSource(factory)).toMatchObject({ source: { url: adapter.keyUrl }, mask: { url: adapter.maskUrl } })
      }
      const truck = created.find(item => item.url === SEASONAL_VEHICLE_ART['green:monster-truck'].url)
      const vintage = created.find(item => item.url === vehicleBitmapUrl('yellow', true))
      const monsterLength = 36 * 1.4
      const monsterHeight = monsterLength * 611 / 768
      expect(seasonalVehicleBitmap('green:monster-truck')).toMatchObject({ car: 'green', bitmap: truck, bounds: { x: -monsterLength / 2, y: -monsterHeight / 2, width: monsterLength, height: monsterHeight } })
      const drawImage = vi.fn()
      const ctx = { drawImage } as unknown as CanvasRenderingContext2D
      for (const car of CAR_IDS) {
        const bitmap = getVehicleBitmap(car)
        expect(bitmap).toBeDefined()
        const bounds = vehicleBitmapBounds(car)
        drawVehicleArtworkOnCanvas(ctx, car)
        expect(drawImage).toHaveBeenLastCalledWith(bitmap, bounds.x, bounds.y, bounds.width, bounds.height)
      }
      const sleigh = created.find(item => item.url === SEASONAL_VEHICLE_ART['green:santas-sleigh'].url)
      drawVehicleArtworkOnCanvas(ctx, 'green', false, 'green:santas-sleigh')
      expect(drawImage).toHaveBeenLastCalledWith(sleigh, -24, -12.15625, 48, 24.3125)
      drawVehicleArtworkOnCanvas(ctx, 'green', false, 'green:monster-truck')
      expect(drawImage).toHaveBeenLastCalledWith(truck, -monsterLength / 2, -monsterHeight / 2, monsterLength, monsterHeight)
      drawVehicleArtworkOnCanvas(ctx, 'yellow', false, true)
      const bounds = vehicleBitmapBounds('yellow', true)
      expect(drawImage).toHaveBeenLastCalledWith(vintage, bounds.x, bounds.y, bounds.width, bounds.height)
      expect(drawImage).toHaveBeenCalledTimes(CAR_IDS.length + 3)

      const skin = studioSkinId('red:firebird', '1'.repeat(64))
      const fallback = vehicleArtworkDescriptor('red', skin)
      expect(fallback.kind).toBe('stock')
      expect(vehicleArtworkDescriptor('red', skin)).toBe(fallback)
      await registerStudioVehicleArt(skin, {
        id: 'red:firebird', label: 'Firebird', kind: 'vehicle-skin', rarity: 'Legendary', car: 'red',
        artwork: { type: 'upload', dataUrl: 'studio-original', width: 300, height: 100 },
      })
      const uploaded = vehicleArtworkDescriptor('red', skin)
      expect(uploaded).toMatchObject({ kind: 'studio', skin, paintable: false, normal: undefined })
      expect(vehicleArtworkDescriptor('red', skin)).toBe(uploaded)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
