import { art, ellipse, polygon } from './artPrimitives'
import { createGroundTileRandom } from './groundTexture'
import type { SceneryPrimitive, TrackEnvironmentDefinition } from './types'

const rect = (
  x: number,
  y: number,
  w: number,
  h: number,
  color: number,
): SceneryPrimitive =>
  polygon(
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
    color,
  )

const BIN = {
  shadow: 14, planes: [
    { x: -12, y: -12, w: 24, h: 24, night: 0x384d4c, day: 0x496d5c },
    { x: -10, y: -12, w: 20, h: 3, night: 0x657675, day: 0x819789 },
  ],
}
const SHELTER = {
  shadow: 32, depth: 17, planes: [
    { x: -28, y: -13, w: 56, h: 26, night: 0x566a70, day: 0xa7b6ad },
    { x: -23, y: -9, w: 46, h: 17, night: 0x354e59, day: 0x80a5a9 },
    { x: -28, y: 10, w: 56, h: 3, night: 0x758287, day: 0xc4c6b9 },
  ],
}
const HOUSE = {
  shadow: 40,
  planes: [
    { x: -34, y: -26, w: 68, h: 52, night: 0x493a44, day: 0x8b5046 },
    { x: -34, y: -26, w: 34, h: 52, night: 0x60454c, day: 0xb97259 },
    { x: -2, y: -26, w: 4, h: 52, night: 0x70535a, day: 0xc6876d },
    { x: 14, y: -14, w: 9, h: 10, night: 0x4b5255, day: 0x8a8377 },
  ],
}
const TOWER_SHADOW = 51

function planes(plan: typeof HOUSE, night: boolean): SceneryPrimitive[] {
  return plan.planes.map(plane => rect(plane.x, plane.y, plane.w, plane.h, night ? plane.night : plane.day))
}

export const CITYSCAPE_ENVIRONMENT: TrackEnvironmentDefinition = {
  label: 'Cityscape',
  day: {
    editorGround: '#858982',
    raceGround: '#858982',
    flyoverGround: '#858982',
    hillSlope: 0x777f79,
    hillPlateau: 0x969b91,
    flyoverHill: '#a2a79b',
    shorelineLand: 0xa8a99a,
    waterFill: 0x396e82,
    waterRipple: 0xa6d2d9,
    waterShoreline: 0xb5bdbc,
    flyoverWater: '#396e82',
  },
  night: {
    editorGround: '#252b31',
    raceGround: '#252b31',
    flyoverGround: '#252b31',
    hillSlope: 0x39444a,
    hillPlateau: 0x4b5759,
    flyoverHill: '#4b5658',
    shorelineLand: 0x64716e,
    waterFill: 0x1e3c52,
    waterRipple: 0x679cae,
    waterShoreline: 0x778b91,
    flyoverWater: '#1e3c52',
  },
  scenery: {
    'city-trash-bin': art('Trash bin', 18, (night) => [
      ellipse(0, 0, BIN.shadow, { radiusY: BIN.shadow, color: 0x141a19, alpha: 0.28 }),
      ...planes(BIN, night),
    ]),
    'city-bus-stop': art('Bus stop', 35, (night) => [
      ellipse(0, 0, SHELTER.shadow, { radiusY: SHELTER.depth, color: 0x141a19, alpha: 0.25 }),
      ...planes(SHELTER, night),
    ]),
    'city-house': art('House', 46, (night) => [
      // Footprint shadow, roof pitches and chimney in plan view.
      ellipse(0, 0, HOUSE.shadow, { radiusY: 29, color: 0x141a19, alpha: 0.25 }),
      ...planes(HOUSE, night),
    ]),
    'city-building': art('Building', 58, (night) => [
      // Shadow and stepped rooftop layers.
      ellipse(0, 0, TOWER_SHADOW, { radiusY: 39, color: 0x141a19, alpha: 0.28 }),
      rect(-43, -35, 86, 70, night ? 0x616c70 : 0xb2b4aa),
      rect(-36, -28, 72, 56, night ? 0x45545b : 0x8e9d9b),
      rect(-30, -22, 60, 44, night ? 0x6b7777 : 0xb9c2b8),
      rect(-8, -7, 16, 14, night ? 0x414f54 : 0x85928c),
    ]),
  },
  groundArt: (variant, night) => {
    const random = createGroundTileRandom(variant, 0xc17e5c)
    const seam = night ? 0x0d1921 : 0x4b5451
    const bevel = night ? 0x6b7a80 : 0xc8cbc2
    const speck = night ? 0x728087 : 0xd3d4cb
    const dark = night ? 0x171f26 : 0x535f59
    const shapes: SceneryPrimitive[] = []
    // Pavement slab joints align at 64 world units across all 256px tiles.
    // Paired shadow/highlight lines create a subtle raised concrete edge.
    for (let i = 0; i <= 4; i++) {
      const at = i * 64
      shapes.push(rect(at, 0, 1.5, 256, seam))
      shapes.push(polygon([[at + 2, 0], [at + 3, 0], [at + 3, 256], [at + 2, 256]],
        bevel, 0.23))
      shapes.push(polygon([[0, at], [256, at], [256, at + 1.5], [0, at + 1.5]],
        seam, 0.35))
      shapes.push(polygon([[0, at + 2], [256, at + 2], [256, at + 3], [0, at + 3]],
        bevel, 0.2))
    }
    // Fine concrete aggregate, chips and a few hairline imperfections.
    for (let i = 0; i < 255; i++) {
      const x = random() * 256
      const y = random() * 256
      const size = 0.7 + random() * 1.7
      shapes.push(ellipse(x, y, size * 1.3, { radiusY: size * 0.7,
        color: i % 3 === 0 ? dark : speck, alpha: night ? 0.26 : 0.25 }))
    }
    for (let i = 0; i < 9; i++) {
      const x = 10 + random() * 230
      const y = 10 + random() * 230
      const len = 5 + random() * 17
      shapes.push(polygon([[x, y], [x + len, y + len * 0.25],
        [x + len + 1, y + len * 0.25 + 1], [x, y + 1]],
      dark, night ? 0.3 : 0.22))
    }
    return shapes
  },
}
