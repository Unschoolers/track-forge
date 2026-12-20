// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSelectedRaceCar } from '@/ui/components/selectedRaceCar'
import * as bitmapArt from '@/presentation/vehicleBitmapArt'
import * as paintArt from '@/presentation/vehiclePaintArt'
import * as studioLoader from '@/presentation/loadStudioSkin'
import { registerStudioSkin, studioSkinId, SLEIGH_SKIN_ID, VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'

describe('selected race car', () => {
  afterEach(() => vi.restoreAllMocks())

  it('updates the vehicle artwork, name, role and color without rebuilding unchanged artwork', () => {
    const figure = createSelectedRaceCar()
    figure.update('red', undefined, 'factory')
    const image = figure.element.querySelector<HTMLImageElement>('.selected-car-art')
    expect(figure.element.dataset.uiSurface).toBe('artwork')
    expect(figure.element.style.getPropertyValue('--car-color')).toBe('#ff4f4f')
    expect(image?.getAttribute('src')).toBe(vehicleBitmapUrl('red'))
    expect(image?.getAttribute('aria-hidden')).toBe('true')
    expect(figure.element.querySelector('.selected-car-name')?.textContent).toBe('Red')
    expect(figure.element.querySelector('.selected-car-role')?.textContent).toBe('Pavement specialist')
    expect(figure.element.querySelector('.selected-car-finish')).toBeNull()
    figure.update('red', undefined, 'factory')
    expect(figure.element.querySelector('.selected-car-art')).toBe(image)
    figure.update('green', undefined, undefined)
    expect(figure.element.querySelector('.selected-car-name')?.textContent).toBe('Green')
    expect(figure.element.querySelector('.selected-car-art')?.getAttribute('src')).toBe(vehicleBitmapUrl('green'))
  })

  it('uses the equipped painted body and labels only actual cosmetics', () => {
    const bitmap = {} as HTMLImageElement
    vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
    const paint = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue({
      toDataURL: () => 'data:image/png;base64,painted',
    } as HTMLCanvasElement)
    const figure = createSelectedRaceCar()
    figure.update('yellow', VINTAGE_SKIN_ID, 'blue')
    expect(paint).toHaveBeenCalledWith(bitmap, 'yellow', 'blue', { skin: VINTAGE_SKIN_ID })
    expect(figure.element.querySelector<HTMLImageElement>('.selected-car-art')?.src).toBe('data:image/png;base64,painted')
    expect(figure.element.querySelector('.selected-car-finish')?.textContent).toBe('Vintage 1920 · Blue paint')
    figure.update('green', SLEIGH_SKIN_ID, 'green')
    expect(paint).toHaveBeenCalledOnce()
    expect(figure.element.querySelector('.selected-car-finish')?.textContent).toBe("Santa's Sleigh")
  })

  it('refreshes studio artwork and its registered label after loading, without changing a later selection', async () => {
    const skin = studioSkinId('red:review-car', 'a'.repeat(64))
    let complete: (() => void) | undefined
    const pending = new Promise<void>(resolve => { complete = resolve })
    vi.spyOn(studioLoader, 'loadStudioSkin').mockReturnValue(pending)
    let loaded = false
    vi.spyOn(bitmapArt, 'vehicleSkinUrl').mockImplementation((car, id) => loaded && id === skin ? '/studio.webp' : vehicleBitmapUrl(car))
    const figure = createSelectedRaceCar()
    figure.update('red', skin, 'factory')
    expect(figure.element.querySelector('.selected-car-finish')?.textContent).toBe('review car')
    const image = figure.element.querySelector<HTMLImageElement>('.selected-car-art')
    loaded = true
    registerStudioSkin(skin, 'Review Edition')
    complete?.()
    await pending
    await Promise.resolve()
    expect(image?.src).toMatch(/\/studio\.webp$/)
    expect(figure.element.querySelector('.selected-car-finish')?.textContent).toBe('Review Edition')

    figure.update('red', skin, undefined)
    figure.update('blue', undefined, 'factory')
    await Promise.resolve()
    expect(figure.element.querySelector('.selected-car-name')?.textContent).toBe('Blue')
    expect(figure.element.querySelector('.selected-car-finish')).toBeNull()
  })
})
