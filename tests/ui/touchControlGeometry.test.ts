import { describe, expect, it } from 'vitest'
import { nearestFreeBox, placementBox, type Box } from '@/ui/screens/touchControlGeometry'

describe('touch control geometry', () => {
  describe('nearestFreeBox', () => {
    it('preserves a valid requested position and clamps an oversized offset to the area edges', () => {
      const valid: Box = { x: 20, y: 15, width: 40, height: 25 }
      expect(nearestFreeBox({ width: 200, height: 120 }, valid, [])).toEqual(valid)
      expect(nearestFreeBox(
        { width: 100, height: 80 },
        { x: -10, y: 70, width: 30, height: 20 },
        [],
      )).toEqual({ x: 0, y: 60, width: 30, height: 20 })
    })

    it('moves to the uniquely nearest side while preserving the requested dimensions and clearance', () => {
      const result = nearestFreeBox(
        { width: 200, height: 100 },
        { x: 75, y: 25, width: 30, height: 30 },
        [{ x: 80, y: 20, width: 40, height: 40 }],
      )

      expect(result).toEqual({ x: 46, y: 25, width: 30, height: 30 })
    })

    it('returns undefined when occupied geometry leaves no position with the required gap', () => {
      expect(nearestFreeBox(
        { width: 100, height: 100 },
        { x: 20, y: 20, width: 30, height: 30 },
        [{ x: 0, y: 0, width: 100, height: 100 }],
      )).toBeUndefined()
    })
  })

  describe('placementBox', () => {
    it('maps normalized travel and integer size percentages across area resizes', () => {
      const base: Box = { x: 0, y: 0, width: 120, height: 80 }
      const placement = { x: 0.25, y: 0.75, size: 50 }

      expect(placementBox({ width: 320, height: 240 }, base, placement)).toEqual({
        x: 65,
        y: 144,
        width: 60,
        height: 48,
      })
      expect(placementBox({ width: 640, height: 480 }, base, placement)).toEqual({
        x: 145,
        y: 324,
        width: 60,
        height: 48,
      })
    })

    it('keeps the minimum axis size and caps each dimension at available area', () => {
      expect(placementBox(
        { width: 70, height: 60 },
        { x: 0, y: 0, width: 40, height: 30 },
        { x: 1, y: 1, size: 10 },
      )).toEqual({ x: 22, y: 12, width: 48, height: 48 })
      expect(placementBox(
        { width: 70, height: 60 },
        { x: 0, y: 0, width: 100, height: 90 },
        { x: 1, y: 1, size: 200 },
      )).toEqual({ x: 0, y: 0, width: 70, height: 60 })
    })
  })
})
