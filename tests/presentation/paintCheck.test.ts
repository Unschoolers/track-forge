import { describe, expect, it } from 'vitest'
import { checkPaintCell, type PaintPolicy } from '../../qa/visual/paintCheck'
import { paintKeyedPixels, type Pigment } from '@/presentation/environments/keyedPaint'

const KEY = [220, 20, 220, 255] as const
const SOFT_PINK = [255, 100, 170, 255] as const
const GLASS = [36, 90, 190, 200] as const
const PIXEL_BYTES = 4

function image(...pixels: readonly (readonly number[])[]): Uint8ClampedArray {
  return new Uint8ClampedArray(pixels.flatMap(pixel => [...pixel]))
}

function magentaPolicy(
  finishCount = 2,
  name: (variant: number, finish: number) => string = (_variant, finish) => `finish-${finish}`,
  apply: (pixels: Uint8ClampedArray, variant: number, finish: number) => void = (pixels, _variant, finish) => {
    const pigment: Pigment = { name: `finish-${finish}`, red: .2 + finish * .2, green: .5, blue: .7 }
    paintKeyedPixels(pixels, pigment)
  },
): PaintPolicy {
  return { mode: 'magenta', finishCount, name, apply }
}

describe('checkPaintCell', () => {
  it('checks cells from byte-offset views without reading neighboring pixels', () => {
    const buffer = new Uint8ClampedArray([0, ...KEY, ...GLASS, 0])
    const input = buffer.subarray(1, -1)
    expect(checkPaintCell(input, input, magentaPolicy(), 0).issues).toEqual([])
  })

  it('rejects invalid cell dimensions and unusable palettes', () => {
    const source = image(KEY)
    expect(() => checkPaintCell(source, source.slice(1), magentaPolicy(), 0)).toThrow(/RGBA/)
    expect(() => checkPaintCell(source, source, magentaPolicy(0), 0)).toThrow(/finish count/)
  })

  it('detects flat paint that replaces texture while preserving alpha and removing magenta', () => {
    const source = image(KEY)
    const flat = magentaPolicy(1, undefined, pixels => pixels.set([220, 140, 70]))
    expect(checkPaintCell(source, source, flat, 0).issues.join()).toContain('lost shading contrast')
  })

  it('reports missing and moved keyed coverage', () => {
    const source = image(KEY, KEY, GLASS, GLASS)
    const missing = checkPaintCell(source, image(GLASS, GLASS, GLASS, GLASS), magentaPolicy(), 0)
    const moved = checkPaintCell(source, image(GLASS, GLASS, KEY, KEY), magentaPolicy(), 0)

    expect(missing.coverage).toBeGreaterThan(0)
    expect(missing.bakedCoverage).toBe(0)
    expect(missing.overlap).toBe(0)
    expect(missing.issues.length).toBeGreaterThan(0)
    expect(moved.coverage).toBeGreaterThan(0)
    expect(moved.bakedCoverage).toBeGreaterThan(0)
    expect(moved.overlap).toBe(0)
    expect(moved.issues.length).toBeGreaterThan(0)
  })

  it('ignores mostly transparent keyed noise when measuring visible coverage', () => {
    const source = image(GLASS, [220, 20, 220, 1], [220, 20, 220, 0])
    const faint = checkPaintCell(source, source.slice(), magentaPolicy(), 0)
    expect(faint.issues).toContain('source paint mask missing or too small')
    const result = checkPaintCell(source, source.slice(), { mode: 'fixed' }, 0)

    expect(result.coverage).toBe(0)
    expect(result.bakedCoverage).toBe(0)
    expect(result.mask).toEqual(new Uint8ClampedArray(source.length))
    expect(result.issues).toEqual([])
  })

  it('allows intentional soft pink in fixed art and flags strong visible magenta', () => {
    const fixedPink = checkPaintCell(image(SOFT_PINK, GLASS), image(SOFT_PINK, GLASS), { mode: 'fixed' }, 0)
    const keyedPink = checkPaintCell(image(KEY, GLASS), image(KEY, GLASS), { mode: 'fixed' }, 0)

    expect(fixedPink.issues).toEqual([])
    expect(keyedPink.issues.length).toBeGreaterThan(0)
  })

  it('flags keyed pigment left behind after a finish is applied', () => {
    const result = checkPaintCell(image(KEY, GLASS), image(KEY, GLASS), magentaPolicy(2, undefined, () => {}), 0)

    expect(result.issues.length).toBeGreaterThan(0)
  })

  it.each([
    [3, 'alpha changed'], [PIXEL_BYTES, 'fixed detail changed'], [PIXEL_BYTES * 2, 'fixed detail changed'],
  ] as const)('detects a protected change at byte %i independently of paint leakage', (byte, problem) => {
    const source = image(KEY, GLASS, SOFT_PINK)
    const policy = magentaPolicy(1, undefined, pixels => {
      paintKeyedPixels(pixels, { name: 'marine', red: .2, green: .5, blue: .7 })
      pixels[byte] = 80
    })
    const result = checkPaintCell(source, source.slice(), policy, 0)
    expect(result.issues.join()).toContain(problem)
  })

  it('requires distinct outputs for distinct finish labels but permits a repeated label', () => {
    const source = image(KEY, GLASS)
    const sameColor = (pixels: Uint8ClampedArray) => {
      paintKeyedPixels(pixels, { name: 'same', red: .3, green: .4, blue: .6 })
    }
    const baked = source.slice()
    const distinctLabels = checkPaintCell(source, baked, magentaPolicy(2, (_variant, finish) => `label-${finish}`, sameColor), 0)
    const repeatedLabel = checkPaintCell(source, baked, magentaPolicy(2, () => 'shared-label', sameColor), 0)

    expect(distinctLabels.issues.length).toBeGreaterThan(0)
    expect(repeatedLabel.issues).toEqual([])
  })

  it('accepts real keyed painting and returns a white mask with source alpha', () => {
    const source = image(KEY, [224, 40, 224, 128], GLASS)
    const pigment: Pigment = { name: 'clay', red: 1.03, green: .34, blue: .1 }
    const baked = source.slice()
    const policy: PaintPolicy = {
      mode: 'magenta',
      finishCount: 2,
      name: (_variant, finish) => finish === 0 ? 'clay' : 'slate',
      apply: (pixels, _variant, finish) => paintKeyedPixels(pixels, finish === 0
        ? pigment
        : { name: 'slate', red: .21, green: .37, blue: .57 }),
    }
    const result = checkPaintCell(source, baked, policy, 0)

    expect(result.issues).toEqual([])
    expect(result.coverage).toBeGreaterThan(0)
    expect(result.bakedCoverage).toBeGreaterThan(0)
    expect(result.mask).toEqual(image([255, 255, 255, 255], [255, 255, 255, 128], [0, 0, 0, 0]))
    expect(result.finishes).toHaveLength(2)
    expect(result.finishes[0]?.pixels).not.toEqual(baked)
  })
})
