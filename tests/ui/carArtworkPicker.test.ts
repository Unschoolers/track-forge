// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { createCarPicker } from '@/ui/components/carPicker'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import * as bitmapArt from '@/presentation/vehicleBitmapArt'
import * as paintArt from '@/presentation/vehiclePaintArt'

describe('car picker artwork', () => {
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

  it('renders the equipped paint on each race setup tile and lets Vintage override yellow paint', () => {
    vi.spyOn(bitmapArt, 'getVehicleBitmap').mockReturnValue({} as HTMLImageElement)
    vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue({ toDataURL: () => 'data:image/png;base64,painted' } as HTMLCanvasElement)
    const picker = createCarPicker('yellow', vi.fn(), { paints: { blue: 'silver', yellow: 'red' }, vintage: true })

    expect(picker.querySelector<HTMLImageElement>('[data-car="blue"] .car-silhouette')?.src).toBe('data:image/png;base64,painted')
    expect(picker.querySelector<HTMLImageElement>('[data-car="blue"] .car-silhouette')?.dataset.paint).toBe('silver')
    expect(picker.querySelector<HTMLImageElement>('[data-car="yellow"] .car-silhouette')?.getAttribute('src')).toBe(vehicleBitmapUrl('yellow', true))
    expect(paintArt.createPaintedVehicleBitmap).toHaveBeenCalledTimes(1)
  })

  it('keeps the Yellow model, Blue paint, selection, and mastery achievement distinct', () => {
    vi.spyOn(bitmapArt, 'getVehicleBitmap').mockReturnValue({} as HTMLImageElement)
    vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue({ toDataURL: () => 'data:image/png;base64,blue' } as HTMLCanvasElement)
    const picker = createCarPicker('yellow', vi.fn(), { paints: { yellow: 'blue' }, masteredCars: ['blue'] })
    const yellow = picker.querySelector<HTMLButtonElement>('[data-car="yellow"]')
    const blue = picker.querySelector<HTMLButtonElement>('[data-car="blue"]')

    expect(yellow?.textContent).toContain('YELLOW')
    expect(yellow?.textContent).toContain('Blue paint')
    expect(yellow?.getAttribute('aria-label')).toBe('Yellow, Blue paint, selected')
    expect(yellow?.getAttribute('aria-pressed')).toBe('true')
    expect(yellow?.dataset.selected).toBe('true')
    expect(yellow?.querySelector('.setup-mastery-indicator')).toBeNull()
    expect(blue?.getAttribute('aria-pressed')).toBe('false')
    expect(blue?.querySelector('.setup-mastery-indicator')).not.toBeNull()
  })
})
