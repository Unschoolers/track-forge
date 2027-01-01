// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { createCarPicker, updateCarPicker } from '@/ui/components/carPicker'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { registerStudioSkin, studioSkinId } from '@/domain/progression/vehicleSkins'
import * as studioLoader from '@/presentation/loadStudioSkin'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import * as bitmapArt from '@/presentation/vehicleBitmapArt'
import * as paintArt from '@/presentation/vehiclePaintArt'

describe('car picker artwork', () => {
  afterEach(() => vi.restoreAllMocks())
  it('shows the shared generated bitmap for each car while retaining selection and accessible labels', () => {
    const onSelect = vi.fn()
    const picker = createCarPicker('yellow', onSelect)
    const urls = new Set<string>()
    const labels = { blue: 'Sport coupe', red: 'Muscle car', green: 'Rally hatch', yellow: 'Pickup' }
    for (const id of CAR_IDS) {
      const choice = picker.querySelector<HTMLButtonElement>(`[data-car="${id}"]`)
      expect(choice?.getAttribute('aria-pressed')).toBe(String(id === 'yellow'))
      const image = choice?.querySelector<HTMLImageElement>('img.car-silhouette')
      expect(image?.getAttribute('src')).toBe(vehicleBitmapUrl(id))
      expect(image?.alt).toBe('')
      urls.add(vehicleBitmapUrl(id))
      expect(choice?.textContent).toBe('')
      expect(choice?.getAttribute('aria-label')).toBe(labels[id])
    }
    expect(urls.size).toBe(4)
    picker.querySelector<HTMLButtonElement>('[data-car="green"]')?.click()
    expect(onSelect).toHaveBeenCalledWith('green')
  })

  it('renders equipped paint on both seasonal bodies and names the cosmetics accessibly', () => {
    const bitmap = {} as HTMLImageElement
    const resolve = vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
    vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue({ toDataURL: () => 'data:image/png;base64,painted' } as HTMLCanvasElement)
    const appearances = {
      blue: { car: 'blue', paint: 'silver', finish: 'matte' },
      yellow: { car: 'yellow', skin: 'yellow:vintage', paint: 'red', finish: 'metallic' },
      green: { car: 'green', skin: 'green:monster-truck', paint: 'green', finish: 'matte' },
    } as const satisfies Partial<Record<ShopAppearance['car'], ShopAppearance>>
    const picker = createCarPicker('yellow', vi.fn(), { appearances })

    expect(picker.querySelector<HTMLImageElement>('[data-car="blue"] .car-silhouette')?.src).toBe('data:image/png;base64,painted')
    expect(picker.querySelector<HTMLImageElement>('[data-car="blue"] .car-silhouette')?.dataset.paint).toBe('silver')
    expect(picker.querySelector<HTMLImageElement>('[data-car="yellow"] .car-silhouette')?.src).toBe('data:image/png;base64,painted')
    expect(picker.querySelector<HTMLImageElement>('[data-car="green"] .car-silhouette')?.src).toBe('data:image/png;base64,painted')
    expect(resolve).toHaveBeenCalledWith('yellow', 'yellow:vintage')
    expect(resolve).toHaveBeenCalledWith('green', 'green:monster-truck')
    expect(paintArt.createPaintedVehicleBitmap).toHaveBeenCalledWith(bitmap, appearances.yellow)
    expect(paintArt.createPaintedVehicleBitmap).toHaveBeenCalledWith(bitmap, appearances.green)
    expect(picker.querySelector('[data-car="yellow"]')?.getAttribute('aria-label')).toBe('Pickup, Vintage 1920, Red paint, Metallic')
    expect(picker.querySelector('[data-car="green"]')?.getAttribute('aria-label')).toBe('Rally hatch, Monster Truck 1980, Black paint')
  })

  it('keeps the Yellow model, Blue paint, selection, and mastery achievement distinct', () => {
    vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue({} as HTMLImageElement)
    vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue({ toDataURL: () => 'data:image/png;base64,blue' } as HTMLCanvasElement)
    const appearance = { car: 'yellow', paint: 'blue', finish: 'matte' } as const
    const picker = createCarPicker('yellow', vi.fn(), { appearances: { yellow: appearance }, masteredCars: ['blue'] })
    const yellow = picker.querySelector<HTMLButtonElement>('[data-car="yellow"]')
    const blue = picker.querySelector<HTMLButtonElement>('[data-car="blue"]')

    expect(yellow?.textContent).not.toContain('YELLOW')
    expect(yellow?.textContent).toContain('Blue paint')
    expect(yellow?.querySelector<HTMLImageElement>('img')?.dataset.finish).toBe('matte')
    expect(paintArt.createPaintedVehicleBitmap).toHaveBeenCalledWith(expect.anything(), appearance)
    expect(yellow?.getAttribute('aria-label')).toBe('Pickup, Blue paint')
    expect(yellow?.getAttribute('aria-pressed')).toBe('true')
    expect(yellow?.querySelector('.setup-mastery-indicator')).toBeNull()
    expect(blue?.getAttribute('aria-pressed')).toBe('false')
    expect(blue?.querySelector('.setup-mastery-indicator')).not.toBeNull()
  })

  it('refreshes only a changed finish, including Metallic on factory paint, while retaining choices and selection focus', () => {
    const bitmap = {} as HTMLImageElement
    vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
    const render = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockImplementation((_bitmap, appearance) =>
      ({ toDataURL: () => `data:image/png;base64,${appearance.finish}` }) as HTMLCanvasElement)
    const matte = { car: 'blue', paint: 'silver', finish: 'matte' } as const
    const metallic = { car: 'yellow', paint: 'factory', finish: 'metallic' } as const
    const picker = createCarPicker('yellow', vi.fn(), { appearances: { blue: matte } })
    document.body.append(picker)
    const yellow = picker.querySelector<HTMLButtonElement>('[data-car="yellow"]')
    const blue = picker.querySelector<HTMLButtonElement>('[data-car="blue"]')
    const originalYellow = yellow?.querySelector('img')
    const originalBlue = blue?.querySelector('img')
    yellow?.focus()
    updateCarPicker(picker, 'yellow', { appearances: { yellow: metallic, blue: matte } })
    expect(render).toHaveBeenLastCalledWith(bitmap, metallic)
    expect(render).toHaveBeenCalledTimes(2)
    expect(picker.querySelector('[data-car="yellow"]')).toBe(yellow)
    expect(document.activeElement).toBe(yellow)
    expect(yellow?.querySelector('img')).not.toBe(originalYellow)
    expect(yellow?.querySelector<HTMLImageElement>('img')?.dataset.finish).toBe('metallic')
    expect(yellow?.getAttribute('aria-label')).toBe('Pickup, Metallic')
    expect(blue?.querySelector('img')).toBe(originalBlue)

    updateCarPicker(picker, 'blue', { appearances: { yellow: metallic, blue: matte }, ghostSetups: [{ car: 'blue', laps: 1 }] })
    expect(render).toHaveBeenCalledTimes(2)
    expect(blue?.getAttribute('aria-pressed')).toBe('true')
    expect(blue?.querySelector('.setup-ghost-indicator')).not.toBeNull()
    expect(blue?.querySelector('img')).toBe(originalBlue)
    picker.remove()
  })

  it('refreshes the mounted Studio artwork and labels with its latest finish', async () => {
    const skin = studioSkinId('red:picker-preview', 'b'.repeat(64))
    let complete: (() => void) | undefined
    const pending = new Promise<void>(resolve => { complete = resolve })
    vi.spyOn(studioLoader, 'loadStudioSkin').mockReturnValue(pending)
    const stock = {} as HTMLImageElement
    const uploaded = {} as HTMLImageElement
    let loaded = false
    vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockImplementation(() => loaded ? uploaded : stock)
    const render = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockImplementation((bitmap, appearance) =>
      ({ toDataURL: () => `data:image/png;base64,${bitmap === uploaded ? 'uploaded' : 'stock'}-${appearance.finish}` }) as HTMLCanvasElement)
    const matte = { car: 'red', skin, paint: 'rose', finish: 'matte' } as const
    const chrome = { ...matte, finish: 'chrome' } as const
    const picker = createCarPicker('red', vi.fn(), { appearances: { red: matte } })
    const original = picker.querySelector('[data-car="red"] img')
    updateCarPicker(picker, 'red', { appearances: { red: chrome } })
    const mounted = picker.querySelector<HTMLImageElement>('[data-car="red"] img')
    expect(mounted).not.toBe(original)

    loaded = true
    registerStudioSkin(skin, 'Picker Edition')
    complete?.()
    await pending
    await Promise.resolve()
    expect(mounted?.src).toBe('data:image/png;base64,uploaded-chrome')
    expect(mounted?.dataset.finish).toBe('chrome')
    expect(render).toHaveBeenLastCalledWith(uploaded, chrome)
    expect(picker.querySelector('[data-car="red"]')?.getAttribute('aria-label')).toBe('Muscle car, Picker Edition, Rose paint, Chrome')
  })
})
