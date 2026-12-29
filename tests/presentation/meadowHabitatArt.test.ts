import { describe, expect, it, vi } from 'vitest'
import { drawZoneArt } from '@/presentation/environments/zoneArt'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { SCENERY_SPRITE_SIZE, WOODLAND_ATLAS } from '@/presentation/environments/sceneryBitmapArt'

const { sheet, draw, ink } = vi.hoisted(() => ({ sheet: {}, draw: vi.fn(), ink: vi.fn() }))
vi.mock('@/presentation/environments/sceneryBitmapArt', async original => ({
  ...await original<typeof import('@/presentation/environments/sceneryBitmapArt')>(),
  woodlandSheet: () => sheet,
}))
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: () => ({ context: {
    getTransform: () => ({ a: 1, b: 0 }), translate: vi.fn(), scale: vi.fn(), save: vi.fn(), restore: vi.fn(),
    drawImage: draw, fillRect: ink, createRadialGradient: () => ({ addColorStop: vi.fn() }),
    beginPath: vi.fn(), ellipse: vi.fn(), fill: vi.fn(),
  } }),
}))

describe('woodland stamps', () => {
  it.each([false, true])('uses all sixteen isolated cells for night=%s', night => {
    const { context } = createArtCanvas(192)
    const cells = new Set<string>()
    const size = SCENERY_SPRITE_SIZE
    for (const [row, feature] of (['pine', 'birch', 'outcrop'] as const).entries()) {
      for (let col = 0; col < WOODLAND_ATLAS.columns; col++) {
        vi.clearAllMocks()
        drawZoneArt(context, { feature, variant: col }, 0, night)
        const body = [sheet, col * size, row * size, size, size]
        expect(draw.mock.calls[0]?.slice(0, 5)).toEqual(body)
        expect(draw.mock.calls.at(-1)?.slice(0, 5)).toEqual(body)
        expect(ink).toHaveBeenCalledTimes(night ? 2 : 1)
        for (const [source, x, y] of draw.mock.calls) {
          expect(source).toBe(sheet)
          cells.add([x, y].join(':'))
        }
      }
    }
    expect(cells.size).toBe(WOODLAND_ATLAS.columns * WOODLAND_ATLAS.rows)
  })

  it('rejects a column outside the selected row', () => {
    const { context } = createArtCanvas(192)
    expect(() => drawZoneArt(context, { feature: 'pine', variant: WOODLAND_ATLAS.columns }, 0, false)).toThrow('Unknown woodland variant')
  })
})
