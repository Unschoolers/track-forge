import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ROOM_LANDMARKS, type RoomLandmark } from '@/presentation/environments/kidsRoom/landmarks'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { drawZoneArt } from '@/presentation/environments/zoneArt'

const { context, shadows, stack } = vi.hoisted(() => {
  type Shadow = { shadowOffsetX: number; shadowOffsetY: number }
  const shadows: Shadow[] = []
  const stack: Shadow[] = []
  const copyShadow = (): Shadow => ({ shadowOffsetX: context.shadowOffsetX, shadowOffsetY: context.shadowOffsetY })
  const paint = (): void => {
    if (context.shadowOffsetX || context.shadowOffsetY) shadows.push(copyShadow())
  }
  const gradient = () => ({ addColorStop() {} })
  const context = {
    shadowOffsetX: 0, shadowOffsetY: 0, globalAlpha: 1,
    getTransform: () => ({ a: 1, b: 0 }),
    save: () => { stack.push(copyShadow()) },
    restore: () => { Object.assign(context, stack.pop()) },
    fill: paint, stroke: paint, fillRect: paint, drawImage: paint, fillText: paint,
    createLinearGradient: gradient, createRadialGradient: gradient,
    beginPath() {}, clip() {}, closePath() {}, ellipse() {}, lineTo() {}, moveTo() {},
    quadraticCurveTo() {}, rotate() {}, roundRect() {}, scale() {}, setLineDash() {}, translate() {},
  }
  return { context, shadows, stack }
})

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: () => ({ context }),
}))
vi.mock('@/presentation/environments/sceneryBitmapArt', async original => ({
  ...await original<typeof import('@/presentation/environments/sceneryBitmapArt')>(),
  bedroomZoneBitmap: () => ({}),
}))

beforeEach(() => {
  vi.stubGlobal('Path2D', class {
    closePath() {}
    lineTo() {}
    moveTo() {}
    quadraticCurveTo() {}
    rect() {}
    roundRect() {}
  })
})
afterEach(() => vi.unstubAllGlobals())

function castLayers(feature: RoomLandmark, variant: number, night: boolean): number[] {
  shadows.length = 0
  const { context: canvas } = createArtCanvas(288)
  drawZoneArt(canvas, { feature, variant }, 0, night)
  expect(stack).toHaveLength(0)
  expect([canvas.shadowOffsetX, canvas.shadowOffsetY]).toEqual([0, 0])
  expect(shadows.every(({ shadowOffsetX, shadowOffsetY }) => shadowOffsetX > 0 && shadowOffsetY > 0)).toBe(true)
  return [...new Set(shadows.map(({ shadowOffsetX }) => shadowOffsetX))]
}

const landmarks = Object.keys(ROOM_LANDMARKS).filter((feature): feature is RoomLandmark => Object.hasOwn(ROOM_LANDMARKS, feature))
it.each(landmarks)('composites multiple southeast cutout shadows for every %s variant', feature => {
  for (const variant of [0, 1, 2, 3]) {
    const day = castLayers(feature, variant, false)
    const night = castLayers(feature, variant, true)
    expect(day.length).toBeGreaterThanOrEqual(2)
    expect(night).toHaveLength(day.length)
    expect(Math.max(...night)).toBeLessThan(Math.max(...day))
  }
})
