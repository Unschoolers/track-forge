import { describe, expect, it, vi } from 'vitest'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap, loadVehicleBitmapArt, vehicleBitmapBounds, vehicleBitmapUrl, SEASONAL_VEHICLE_ART, seasonalVehicleBitmap } from '@/presentation/vehicleBitmapArt'
import { drawVehicleArtworkOnCanvas } from '@/presentation/vehicleArtwork'

describe('shared vehicle bitmap assets', () => {
  it('loads once and paints the exact registered bitmap in the flyover', async () => {
    const dimensions: Record<CarId, number> = { blue: 374, red: 324, green: 448, yellow: 363 }
    const created: TestImage[] = []
    class TestImage {
      onload: (() => void) | undefined
      onerror: (() => void) | undefined
      naturalWidth = 768
      naturalHeight = 0
      constructor() { created.push(this) }
      set src(url: string) {
        if (url === vehicleBitmapUrl('yellow', true)) { this.naturalWidth = 256; this.naturalHeight = 116; this.onload?.(); return }
        if (url === SEASONAL_VEHICLE_ART['green:monster-truck'].url) { this.naturalHeight = 611; this.onload?.(); return }
        const car = CAR_IDS.find(id => vehicleBitmapUrl(id) === url)
        if (!car) throw new Error('Unexpected image URL')
        this.naturalHeight = dimensions[car]
        this.onload?.()
      }
    }
    vi.stubGlobal('Image', TestImage)
    try {
      const loading = loadVehicleBitmapArt()
      expect(loadVehicleBitmapArt()).toBe(loading)
      await loading
      expect(created).toHaveLength(6)
      const monsterLength = 36 * 1.4
      const monsterHeight = monsterLength * 611 / 768
      expect(seasonalVehicleBitmap('green:monster-truck')).toMatchObject({ car: 'green', bitmap: created[5], bounds: { x: -monsterLength / 2, y: -monsterHeight / 2, width: monsterLength, height: monsterHeight } })
      const drawImage = vi.fn()
      const ctx = { drawImage } as unknown as CanvasRenderingContext2D
      for (const car of CAR_IDS) {
        const bitmap = getVehicleBitmap(car)
        expect(bitmap).toBeDefined()
        const bounds = vehicleBitmapBounds(car)
        drawVehicleArtworkOnCanvas(ctx, car)
        expect(drawImage).toHaveBeenLastCalledWith(bitmap, bounds.x, bounds.y, bounds.width, bounds.height)
      }
      drawVehicleArtworkOnCanvas(ctx, 'green', false, 'green:monster-truck')
      expect(drawImage).toHaveBeenLastCalledWith(created[5], -monsterLength / 2, -monsterHeight / 2, monsterLength, monsterHeight)
      drawVehicleArtworkOnCanvas(ctx, 'yellow', false, true)
      const bounds = vehicleBitmapBounds('yellow', true)
      expect(drawImage).toHaveBeenLastCalledWith(created[4], bounds.x, bounds.y, bounds.width, bounds.height)
      expect(drawImage).toHaveBeenCalledTimes(created.length)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
