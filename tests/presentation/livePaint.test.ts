import { describe, expect, it, vi } from 'vitest'
import { EMPTY_PARTY_PAINT, isPartyPaint, PAINT_COLUMNS, PAINT_ROWS, PaintGrid } from '@/domain/party/paint'
import { LivePaint, type LiveBrush } from '@/presentation/livePaint'

// Four reference pixels represent body, glass, transparency and a bright reflection.
// Keep the geometry, mask application, stroke interpolation and codec real.
vi.mock('@/presentation/vehicleBitmapArt', () => {
  const stock = { naturalWidth: 768, naturalHeight: 384, layer: 'factory' }
  return { getVehicleBitmap: () => stock }
})
vi.mock('@/presentation/vehiclePaintArt', () => ({
  vehiclePaintSource: () => ({ source: { layer: 'key' }, mask: { layer: 'mask' } }),
  createVehiclePaintContext(width: number, height: number) {
    const canvas = { width, height, data: new Uint8ClampedArray(width * height * 4) }
    return {
      canvas,
      clearRect() { canvas.data.fill(0) },
      drawImage({ layer }: { layer: string }) {
        const pixel = layer === 'factory' ? [0, 64, 200, 255] : [255, 0, 255, 255]
        for (let i = 0; i < canvas.data.length; i += 4) canvas.data.set(pixel, i)
        if (layer === 'mask') {
          canvas.data[7] = 0
          canvas.data.fill(0, (height - 20) * width * 4)
        }
        canvas.data[11] = 0
        if (layer === 'factory') canvas.data[19] = 128
        if (layer === 'key') canvas.data.set([255, 220, 255], 12)
      },
      getImageData: () => ({ width, height, data: canvas.data.slice() }),
      putImageData: (image: ImageData) => canvas.data.set(image.data),
    }
  },
}))

function pixels(paint: LivePaint) {
  const canvas = paint.canvas
  if (!('data' in canvas) || !(canvas.data instanceof Uint8ClampedArray)) throw new Error('Missing test pixels')
  return canvas.data
}

const fill: LiveBrush = { tool: 'fill', color: '#aBc123', secondary: '#0032da', size: .05 }

describe('Nearby body paint', () => {
  it('retains factory glass, highlights and alpha while changing diffuse color, then undoes exactly', () => {
    const paint = new LivePaint('blue')
    const original = pixels(paint).slice()
    expect(paint.encode()).toBe(EMPTY_PARTY_PAINT)
    expect(paint.begin(fill, .25, .25)).toBe(true)
    expect([...pixels(paint).slice(0, 4)]).toEqual([171, 193, 35, 255])
    expect(pixels(paint).slice(4, 12)).toEqual(original.slice(4, 12))
    expect(pixels(paint)[14]).toBeGreaterThan(220)
    expect(paint.begin(fill, .25, .25)).toBe(false)
    expect(paint.undo()).toBe(true)
    expect(pixels(paint).every((value, i) => value === original[i])).toBe(true)
    expect(paint.canUndo).toBe(false)
    expect(paint.undo()).toBe(false)
  })

  it('paints windows only for Hide, restoring factory glass on erase or undo without changing alpha', () => {
    const hide = new LivePaint('blue', 'hide-camouflage')
    const original = pixels(hide).slice()
    const general = new LivePaint('blue', 'body-mask')
    expect(hide.begin(fill, 0, 0)).toBe(true)
    const full = pixels(hide).slice()
    expect(full.slice(4, 8)).toEqual(full.slice(0, 4))
    expect(full.slice(4, 8)).not.toEqual(original.slice(4, 8))
    expect(full.slice(8, 12)).toEqual(original.slice(8, 12))
    expect(full.slice(16, 19)).toEqual(full.slice(0, 3))
    expect(full[19]).toBe(128)
    expect(general.apply(hide.encode())).toBe(true)
    expect(pixels(general).slice(4, 8)).toEqual(original.slice(4, 8))
    expect(hide.begin({ ...fill, tool: 'erase' }, 0, 0)).toBe(true)
    expect(pixels(hide).slice(4, 8)).toEqual(original.slice(4, 8))
    expect(hide.undo()).toBe(true)
    expect(pixels(hide).every((value, i) => value === full[i])).toBe(true)
    expect(hide.undo()).toBe(true)
    expect(pixels(hide).every((value, i) => value === original[i])).toBe(true)
  })

  it('picks only visible car pixels including glass before and after painting', () => {
    const paint = new LivePaint('blue', 'hide-camouflage')
    expect(paint.canvas.width).toBe(384)
    for (const painted of [false, true]) {
      if (painted) expect(paint.begin(fill, .5, .5)).toBe(true)
      expect(paint.contains(1.5, .5)).toBe(true)
      expect(paint.contains(2.5, .5)).toBe(false)
      expect(paint.contains(4, 0)).toBe(true)
      expect(paint.contains(-.1, 0)).toBe(false)
      expect(paint.contains(paint.canvas.width, 0)).toBe(false)
      expect(paint.contains(0, paint.canvas.height)).toBe(false)
      expect(paint.contains(0, NaN)).toBe(false)
    }
  })

  it('interpolates sparse swipes, erases locally and uses one undo per stroke', () => {
    const paint = new LivePaint('red')
    expect(paint.begin({ ...fill, tool: 'brush' }, .1, .5)).toBe(true)
    expect(paint.move(.9, .5)).toBe(true)
    paint.end()
    expect(paint.move(1, 1)).toBe(false)
    const strip = paint.encode()
    const grid = new PaintGrid()
    expect(grid.apply(strip)).toBe(true)
    const middle = PAINT_COLUMNS * PAINT_ROWS / 2
    const inset = Math.ceil(PAINT_COLUMNS * .1)
    expect(grid.cells.slice(middle + inset, middle + PAINT_COLUMNS - inset).every(slot => slot !== 0)).toBe(true)
    expect(paint.begin({ ...fill, tool: 'erase' }, .5, .5)).toBe(true)
    expect(grid.apply(paint.encode())).toBe(true)
    expect(grid.cells[middle + PAINT_COLUMNS / 2]).toBe(0)
    expect(grid.cells[middle + PAINT_COLUMNS / 4]).not.toBe(0)
    expect(paint.undo()).toBe(true)
    expect(paint.encode()).toBe(strip)
    expect(paint.undo()).toBe(true)
    expect(paint.encode()).toBe(EMPTY_PARTY_PAINT)
  })

  it('copies two-tone camo to another car without carrying local undo history', () => {
    const sender = new LivePaint('yellow', 'hide-camouflage')
    const receiver = new LivePaint('yellow', 'hide-camouflage')
    expect(sender.begin({ ...fill, tool: 'camo', secondary: '#000000' }, .5, .5)).toBe(true)
    const data = sender.encode()
    const grid = new PaintGrid()
    expect(grid.apply(data)).toBe(true)
    expect(new Set(grid.cells)).toEqual(new Set([1, 2]))
    expect(receiver.apply(data)).toBe(true)
    expect(receiver.apply(data)).toBe(false)
    expect(receiver.canUndo).toBe(false)
    expect(pixels(receiver).every((value, i) => value === pixels(sender)[i])).toBe(true)
    expect(sender.undo()).toBe(true)
    expect(receiver.encode()).toBe(data)
    expect(receiver.apply(EMPTY_PARTY_PAINT)).toBe(true)
    expect(receiver.encode()).toBe(EMPTY_PARTY_PAINT)
  })

  it('rejects invalid paint and coordinates without altering prior work', () => {
    const paint = new LivePaint('green')
    expect(paint.begin(fill, 0, 0)).toBe(true)
    const data = paint.encode()
    for (const bad of ['', data.slice(1), `${data}1`, `g${data.slice(1)}`, `${data.slice(0, -1)}*`]) {
      expect(isPartyPaint(bad)).toBe(false)
      expect(paint.apply(bad)).toBe(false)
    }
    expect(paint.begin({ ...fill, color: '#fff' }, 1, 1)).toBe(false)
    expect(paint.begin({ ...fill, size: NaN }, 1, 1)).toBe(false)
    expect(paint.begin({ ...fill, tool: 'brush' }, Infinity, 1)).toBe(false)
    expect(paint.encode()).toBe(data)
    expect(paint.undo()).toBe(true)
  })

  it('saturates the palette without changing earlier strokes, then reclaims erased colors', () => {
    const grid = new PaintGrid()
    for (let i = 0; i < 63; i++) grid.cells[i] = grid.color(`#${i.toString(16).padStart(6, '0')}`)
    const full = grid.encode()
    expect(grid.color('#000040')).toBe(63)
    expect(grid.encode()).toBe(full)
    grid.cells[10] = 0
    expect(grid.color('#abcdef')).toBe(11)
    expect(grid.palette[11]).toBe(0xabcdef)
  })
})
