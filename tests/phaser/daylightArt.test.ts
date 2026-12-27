// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { daylightArt, groundFrame, lightGround, lightMeadowPlateau, lightSurface } from '@/presentation/environments/daylightArt'

function source(width: number, height: number) {
  const image = new Image()
  Object.defineProperties(image, { naturalWidth: { value: width }, naturalHeight: { value: height } })
  return image
}

describe('daytime ground and surface light', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('wraps every direction through the same 4 by 2 field, preserving the night hash', () => {
    for (let y = -4; y <= 4; y++) for (let x = -8; x <= 8; x++) {
      const tile = { x, y, variant: 3 }
      expect(groundFrame(tile, false)).toBe((y & 1) * 4 + (x & 3))
      expect(groundFrame(tile, true)).toBe(3)
    }
  })

  it('rejects packed art with missing gutters or a missing shoulder', () => {
    expect(() => daylightArt('grass', source(512, 1024), source(512, 1024))).toThrow(/dimensions/)
    expect(() => daylightArt('grass', source(512, 1040), source(384, 1024))).toThrow(/dimensions/)
  })

  it.each([['desert', 1], ['kids-room', .55]] as const)('aligns %s across padded ground and transparent road tiles at the intended exposure', (environment, strength) => {
    const row = ['grass', 'desert', 'cityscape', 'kids-room'].indexOf(environment)
    const context = { drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), globalCompositeOperation: 'source-over', globalAlpha: 1 }
    const exposures: number[] = []
    context.drawImage.mockImplementation(() => { exposures.push(context.globalAlpha) })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
    const canvas = document.createElement('canvas').getContext('2d')
    if (!canvas) throw new Error('Missing test canvas')
    const sheet = source(512, 1040)
    const shoulders = source(512, 1024)
    const art = daylightArt(environment, sheet, shoulders)
    expect(context.drawImage).toHaveBeenCalledWith(shoulders, row * 128, 0, 128, 1024, 0, 0, 128, 1024)
    lightGround(canvas, art, 6, 64)
    lightSurface(canvas, art, { x: -2, y: -1, variant: 1 })
    const sample = [sheet, 256, row * 260 + 130, 128, 128]
    expect(context.drawImage).toHaveBeenNthCalledWith(2, ...sample, 64, 64, 256, 256)
    expect(context.drawImage).toHaveBeenNthCalledWith(3, ...sample, -512, -256, 256, 256)
    expect(context.globalCompositeOperation).toBe('source-atop')
    expect(exposures).toEqual([1, strength, .78 * strength])
    expect(context.restore).toHaveBeenCalledTimes(2)
  })

  it('bakes meadow tone into the ground only, preserving shoulders and actual scenery shadows', () => {
    const putImageData = vi.fn()
    const context = { drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), globalCompositeOperation: 'source-over', globalAlpha: 1,
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
    const canvas = document.createElement('canvas').getContext('2d')
    if (!canvas) throw new Error('Missing test canvas')
    const shoulders = source(512, 1024)
    const art = daylightArt('grass', source(512, 1040), shoulders)
    expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(shoulders, 0, 0, 128, 1024, 0, 0, 128, 1024)
    expect(art.groundDiffuse).toMatchObject({ width: 128, height: 64 })
    context.drawImage.mockClear()
    for (let frame = 0; frame < 8; frame++) {
      lightGround(canvas, art, frame, 64)
      lightSurface(canvas, art, { x: frame % 4, y: Math.floor(frame / 4), variant: frame })
    }
    expect(context.drawImage.mock.calls).toEqual(Array.from({ length: 8 }, (_, frame) => [
      art.groundDiffuse, frame % 4 * 32, Math.floor(frame / 4) * 32, 32, 32, 64, 64, 256, 256,
    ]))
    expect(putImageData).toHaveBeenCalledOnce()
    expect(context.save).not.toHaveBeenCalled()
    expect(context.restore).not.toHaveBeenCalled()
    expect(context.globalAlpha).toBe(1)
    expect(context.globalCompositeOperation).toBe('source-over')
  })

  it('matches the existing Meadow diffuse frame on a raised world tile, including negative coordinates', () => {
    const context = { drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), globalAlpha: 1,
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData: vi.fn() }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
    const canvas = document.createElement('canvas').getContext('2d')
    if (!canvas) throw new Error('Missing test canvas')
    const sheet = source(512, 1040), shoulders = source(512, 1024)
    const meadow = daylightArt('grass', sheet, shoulders)
    const city = daylightArt('cityscape', sheet, shoulders)
    const tile = { x: -2, y: -1, variant: 1 }
    context.drawImage.mockClear()
    lightMeadowPlateau(canvas, city, tile)
    lightMeadowPlateau(canvas, undefined, tile)
    expect(context.drawImage).not.toHaveBeenCalled()
    lightMeadowPlateau(canvas, meadow, tile)
    expect(context.translate).toHaveBeenCalledExactlyOnceWith(-512, -256)
    expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(meadow.groundDiffuse, 64, 32, 32, 32, 0, 0, 256, 256)
    expect(context.save).toHaveBeenCalledOnce()
    expect(context.restore).toHaveBeenCalledOnce()
  })

  it('keeps city road shoulders, bakes one paving wear field, and never draws the unattached cast shadows', () => {
    const putImageData = vi.fn()
    const context = { drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), globalCompositeOperation: 'source-over', globalAlpha: 1,
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
    const canvas = document.createElement('canvas').getContext('2d')
    if (!canvas) throw new Error('Missing test canvas')
    const sheet = source(512, 1040)
    const shoulders = source(512, 1024)
    const art = daylightArt('cityscape', sheet, shoulders)
    expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(shoulders, 256, 0, 128, 1024, 0, 0, 128, 1024)
    expect(art.groundDiffuse).toMatchObject({ width: 128, height: 64 })
    expect(putImageData).toHaveBeenCalledOnce()
    context.drawImage.mockClear()
    for (let frame = 0; frame < 8; frame++) {
      lightGround(canvas, art, frame, 64)
      lightSurface(canvas, art, { x: frame % 4, y: Math.floor(frame / 4), variant: frame })
    }
    expect(context.drawImage.mock.calls).toEqual(Array.from({ length: 8 }, (_, frame) => [
      art.groundDiffuse, frame % 4 * 32, Math.floor(frame / 4) * 32, 32, 32, 64, 64, 256, 256,
    ]))
    expect(putImageData).toHaveBeenCalledOnce()
  })
})
