import { expect, it } from 'vitest'
import { ReliefGeometry } from '@/phaser/rendering/reliefGeometry'
import { DESERT_FEATURES, isDesertFeature, isOutpost } from '@/presentation/environments/desert/catalog'
import { OUTPOST_PALETTE } from '@/presentation/environments/desert/sheets'
import { type RaisedItem, reliefLayout, TOPS } from '@/presentation/environments/reliefAtlas'

const sheet = { frame: () => ({ u: .25, v: .125, w: .25, h: .125 }) }
const origin: RaisedItem = { kind: 'desert-route', x: 0, y: 0, size: 100, feature: 'roadhouse', angle: 0, variant: 0, phase: 0 }

const landmarks = Object.keys(DESERT_FEATURES).filter(isDesertFeature).flatMap(feature =>
  Array.from({ length: DESERT_FEATURES[feature].count }, (_, variant) => ({ ...origin, feature, variant })))

it('fits all 48 designs, finishes and both wall exposures on one mobile page independent of heading', () => {
  const finishes = landmarks.flatMap(item => isOutpost(item.feature)
    ? OUTPOST_PALETTE.map((_, finish) => ({ ...item, finish })) : [item])
  const layout = reliefLayout([...finishes, ...finishes.map(item => ({ ...item, angle: 2 }))], true)
  expect(landmarks).toHaveLength(48)
  expect(layout.frames).toHaveLength(finishes.length + 10)
  expect(Math.max(layout.width, layout.height)).toBeLessThanOrEqual(2048)
  for (const { x, y, w, h } of layout.frames) {
    expect(x + w).toBeLessThanOrEqual(layout.width)
    expect(y + h).toBeLessThanOrEqual(layout.height)
  }
})

it('keeps each wall foot fixed and exchanges the visible faces across the centre of every building', () => {
  for (const item of landmarks) {
    if (item.feature === 'mesa' || item.feature === 'palm') continue
    const geometry = new ReliefGeometry({ ...item, angle: .28 }, sheet)
    geometry.project(0, 0, 0)
    expect(geometry.indices).toHaveLength(8)
    const feet = () => geometry.vertices.slice(0, -16).filter((_, i) => i % 8 === 4 || i % 8 === 5)
    const base = feet()
    expect(base.length).toBeGreaterThan(0)
    geometry.project(-120, 13, 0)
    const left = geometry.indices.slice()
    expect(left.length).toBeGreaterThan(8)
    geometry.project(120, -13, 0)
    expect(feet()).toEqual(base)
    expect(geometry.indices).not.toEqual(left)
    expect(geometry.vertices.every(Number.isFinite)).toBe(true)
    expect(geometry.indices.every(index => index >= 0 && index * 4 < geometry.vertices.length)).toBe(true)
  }
})

it.each(['tree', 'pine', 'birch', 'mesa', 'palm', 'casino', 'roadhouse', 'hangar', 'frontier', 'paddock'] as const)(
  'centres and bounds the projected %s top and reverses its travel with the camera', feature => {
    const mesh = new ReliefGeometry({ ...origin, feature }, sheet)
    const center = (cameraX: number) => {
      mesh.project(cameraX, 0, 0)
      return ((mesh.vertices.at(-16) ?? NaN) + (mesh.vertices.at(-8) ?? NaN)) / 2
    }
    expect(center(0)).toBeCloseTo(0)
    const offset = center(-200)
    expect(offset).toBeGreaterThan(0)
    expect(offset).toBeLessThan(TOPS[feature].lift * origin.size)
    expect(center(200)).toBeCloseTo(-offset)
  },
)
