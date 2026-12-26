import { describe, expect, it } from 'vitest'
import { balloonPosition, balloonSpaces } from '@/ui/screens/driverBalloon'

const portrait = { left: 14, top: 229, width: 362, height: 392 }
const sticker = { left: 74, top: 260, width: 312, height: 549 }
const winterRatio = 1106 / 1422

describe('head-safe greeting placement', () => {
  it('offers room above the Winter Blue head rather than clamping a side bubble across her face', () => {
    const spaces = balloonSpaces(portrait, sticker, winterRatio)
    const above = spaces.find(space => space.side === 'down')
    if (!above) throw new Error('Missing space above')
    expect(spaces.filter(space => space.side === 'right' || space.side === 'left')
      .every(space => space.region.width < 148)).toBe(true)
    const bubble = { width: 288, height: 70 }
    expect(above.region.height).toBeGreaterThan(bubble.height)
    const position = balloonPosition(above, bubble)
    const artTop = sticker.top + (sticker.height - sticker.width / winterRatio) / 2
    expect(position.top + bubble.height).toBeLessThanOrEqual(artTop - 25)
    expect(position.left).toBeGreaterThanOrEqual(portrait.left)
    expect(position.left + bubble.width).toBeLessThanOrEqual(portrait.left + portrait.width)
  })

  it('uses the opposite side when a custom sticker is moved toward the left', () => {
    const spaces = balloonSpaces(portrait, { ...sticker, left: 0, width: 162, height: 250 }, .65)
    const side = spaces[0]
    if (!side) throw new Error('Missing side space')
    expect(side.side).toBe('left')
    const bubble = { width: 180, height: 85 }
    expect(side.region.width).toBeGreaterThan(bubble.width)
    const position = balloonPosition(side, bubble)
    expect(position.left).toBeGreaterThan(81 + 162 * .25)
    expect(position.left + bubble.width).toBeLessThanOrEqual(portrait.left + portrait.width)
  })

  it('offers space below the head in short landscape when there is no room above', () => {
    const area = { left: 388, top: 12, width: 398, height: 288 }
    const spaces = balloonSpaces(area, { left: 365, top: 32, width: 416, height: 324 }, winterRatio)
    const below = spaces.find(space => space.side === 'up')
    if (!below) throw new Error('Missing space below')
    expect(below.region.top).toBeGreaterThan(32 + 324 * .32)
    const bubble = { width: 260, height: 75 }
    expect(below.region.height).toBeGreaterThan(bubble.height)
    expect(balloonPosition(below, bubble).top).toBe(below.region.top)
  })
})
