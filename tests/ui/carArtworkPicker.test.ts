// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { createCarPicker } from '@/ui/components/carPicker'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import * as bitmapArt from '@/presentation/vehicleBitmapArt'
import * as paintArt from '@/presentation/vehiclePaintArt'

describe('car picker artwork', () => {
  afterEach(() => vi.restoreAllMocks())
  it('shows the shared generated bitmap for each car while retaining selection and accessible labels', () => {
    const onSelect = vi.fn()
    const picker = createCarPicker('yellow', onSelect)
    const urls = new Set<string>()
    for (const id of CAR_IDS) {
      const choice = picker.querySelector<HTMLButtonElement>(`[data-car="${id}"]`)
      expect(choice?.getAttribute('aria-pressed')).toBe(String(id === 'yellow'))
      const image = choice?.querySelector<HTMLImageElement>('img.car-silhouette')
      expect(image?.getAttribute('src')).toBe(vehicleBitmapUrl(id))
      expect(image?.alt).toBe('')
      urls.add(vehicleBitmapUrl(id))
      expect(choice?.textContent).toContain(id.toUpperCase())
    }
    expect(urls.size).toBe(4)
    picker.querySelector<HTMLButtonElement>('[data-car="green"]')?.click()
    expect(onSelect).toHaveBeenCalledWith('green')
  })

  it('renders equipped paint on both seasonal bodies and names the cosmetics accessibly', () => {
    const bitmap = {} as HTMLImageElement
    const resolve = vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
    vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue({ toDataURL: () => 'data:image/png;base64,painted' } as HTMLCanvasElement)
    const picker = createCarPicker('yellow', vi.fn(), { paints: { blue: 'silver', yellow: 'red', green: 'green' },
      ownership: { vintageSkin: 'equipped', monsterTruckSkin: 'equipped' } })

    expect(picker.querySelector<HTMLImageElement>('[data-car="blue"] .car-silhouette')?.src).toBe('data:image/png;base64,painted')
    expect(picker.querySelector<HTMLImageElement>('[data-car="blue"] .car-silhouette')?.dataset.paint).toBe('silver')
    expect(picker.querySelector<HTMLImageElement>('[data-car="yellow"] .car-silhouette')?.src).toBe('data:image/png;base64,painted')
    expect(picker.querySelector<HTMLImageElement>('[data-car="green"] .car-silhouette')?.src).toBe('data:image/png;base64,painted')
    expect(resolve).toHaveBeenCalledWith('yellow', 'yellow:vintage')
    expect(resolve).toHaveBeenCalledWith('green', 'green:monster-truck')
    expect(paintArt.createPaintedVehicleBitmap).toHaveBeenCalledWith(bitmap, 'yellow', 'red', { skin: 'yellow:vintage' })
    expect(paintArt.createPaintedVehicleBitmap).toHaveBeenCalledWith(bitmap, 'green', 'green', { skin: 'green:monster-truck' })
    expect(picker.querySelector('[data-car="yellow"]')?.getAttribute('aria-label')).toBe('Yellow, Vintage 1920, Red paint')
    expect(picker.querySelector('[data-car="green"]')?.getAttribute('aria-label')).toBe('Green, Monster Truck 1980, Green paint')
  })

  it('keeps the Yellow model, Blue paint, selection, and mastery achievement distinct', () => {
    vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue({} as HTMLImageElement)
    vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue({ toDataURL: () => 'data:image/png;base64,blue' } as HTMLCanvasElement)
    const picker = createCarPicker('yellow', vi.fn(), { paints: { yellow: 'blue' }, masteredCars: ['blue'] })
    const yellow = picker.querySelector<HTMLButtonElement>('[data-car="yellow"]')
    const blue = picker.querySelector<HTMLButtonElement>('[data-car="blue"]')

    expect(yellow?.textContent).toContain('YELLOW')
    expect(yellow?.textContent).toContain('Blue paint')
    expect(yellow?.getAttribute('aria-label')).toBe('Yellow, Blue paint')
    expect(yellow?.getAttribute('aria-pressed')).toBe('true')
    expect(yellow?.querySelector('.setup-mastery-indicator')).toBeNull()
    expect(blue?.getAttribute('aria-pressed')).toBe('false')
    expect(blue?.querySelector('.setup-mastery-indicator')).not.toBeNull()
  })
})
