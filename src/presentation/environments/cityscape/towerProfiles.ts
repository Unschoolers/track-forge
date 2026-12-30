import { TAU } from '@/domain/config'
import { DISTRICT_CELL } from '../districtCatalog'

export interface Corner { readonly x: number; readonly y: number }
type Outline = readonly Corner[]
// Bounds in the original 132 px panel, including the widest night tube,
// cast shadows and two spare texels on every side for bilinear filtering.
export interface Ink { left: number; top: number; right: number; bottom: number }
interface Profile { roof: Ink; crown: Ink; walls: readonly Outline[]; fans: Outline; beacon?: Corner }
const SEGMENTS = 20
const ATRIUM = { rx: 85, ry: 69 }
const POOL = { rx: 81, ry: 83 }
const HALF = .5
export const CENTER = DISTRICT_CELL * HALF

function ellipse({ rx, ry }: typeof POOL): Outline {
  return Array.from({ length: SEGMENTS }, (_, i) => {
    const angle = TAU * i / SEGMENTS
    return { x: CENTER + rx * Math.cos(angle), y: CENTER + ry * Math.sin(angle) }
  })
}

// Clockwise silhouettes registered to the eight original Downtown cells.
// Keep the skybridge above the gap between the two independent building cores.
const TOWERS: readonly Profile[] = [
  {
    roof: { left: 5, top: 10, right: 127, bottom: 123 },
    crown: { left: 21, top: 29, right: 118, bottom: 107 },
    walls: [[
      { x: 24, y: 26 }, { x: 50, y: 26 }, { x: 50, y: 19 }, { x: 141, y: 19 },
      { x: 141, y: 26 }, { x: 166, y: 26 }, { x: 166, y: 42 }, { x: 182, y: 42 },
      { x: 182, y: 150 }, { x: 166, y: 150 }, { x: 166, y: 165 }, { x: 144, y: 165 },
      { x: 144, y: 174 }, { x: 49, y: 174 }, { x: 49, y: 165 }, { x: 24, y: 165 },
      { x: 24, y: 150 }, { x: 10, y: 150 }, { x: 10, y: 42 }, { x: 24, y: 42 },
    ]],
    fans: [],
  },
  {
    roof: { left: 5, top: 16, right: 126, bottom: 116 },
    crown: { left: 17, top: 24, right: 127, bottom: 111 },
    walls: [ellipse(ATRIUM)],
    fans: [{ x: 86, y: 39 }, { x: 106, y: 39 }, { x: 86, y: 153 }, { x: 106, y: 153 }],
  },
  {
    roof: { left: 11, top: 11, right: 121, bottom: 121 },
    crown: { left: 21, top: 13, right: 115, bottom: 111 },
    walls: [[
      { x: 15, y: 16 }, { x: 177, y: 16 }, { x: 177, y: 173 }, { x: 15, y: 173 },
    ]],
    fans: [{ x: 20, y: 38 }, { x: 149, y: 155 }, { x: 165, y: 155 }],
  },
  {
    roof: { left: 9, top: 14, right: 123, bottom: 118 },
    crown: { left: 14, top: 18, right: 128, bottom: 120 },
    walls: [[
      { x: 11, y: 19 }, { x: 148, y: 19 }, { x: 148, y: 42 }, { x: 181, y: 42 },
      { x: 181, y: 173 }, { x: 51, y: 173 }, { x: 51, y: 118 }, { x: 11, y: 118 },
    ]],
    fans: [{ x: 76, y: 150 }, { x: 93, y: 150 }, { x: 109, y: 150 }],
  },
  {
    roof: { left: 9, top: 10, right: 123, bottom: 121 },
    crown: { left: 27, top: 26, right: 115, bottom: 112 },
    walls: [[
      { x: 86, y: 24 }, { x: 104, y: 24 }, { x: 115, y: 32 }, { x: 175, y: 141 },
      { x: 177, y: 157 }, { x: 167, y: 173 }, { x: 23, y: 173 }, { x: 13, y: 157 },
      { x: 15, y: 141 }, { x: 75, y: 32 },
    ]],
    fans: [],
  },
  {
    roof: { left: 5, top: 9, right: 127, bottom: 123 },
    crown: { left: 15, top: 18, right: 127, bottom: 106 },
    walls: [
      [
        { x: 17, y: 13 }, { x: 73, y: 13 }, { x: 79, y: 23 }, { x: 79, y: 168 },
        { x: 73, y: 178 }, { x: 19, y: 178 }, { x: 13, y: 166 }, { x: 13, y: 21 }],
      [
        { x: 116, y: 13 }, { x: 170, y: 13 }, { x: 177, y: 22 }, { x: 177, y: 166 },
        { x: 170, y: 178 }, { x: 117, y: 178 }, { x: 111, y: 167 }, { x: 111, y: 25 }],
    ],
    fans: [{ x: 37, y: 33 }, { x: 147, y: 143 }],
  },
  {
    roof: { left: 11, top: 9, right: 121, bottom: 123 },
    crown: { left: 20, top: 31, right: 74, bottom: 100 },
    walls: [ellipse(POOL)],
    fans: [],
  },
  {
    roof: { left: 9, top: 9, right: 123, bottom: 122 },
    crown: { left: 17, top: 31, right: 125, bottom: 105 },
    walls: [[
      { x: 62, y: 21 }, { x: 130, y: 21 }, { x: 130, y: 44 }, { x: 157, y: 44 },
      { x: 157, y: 67 }, { x: 175, y: 67 }, { x: 175, y: 128 }, { x: 157, y: 128 },
      { x: 157, y: 144 }, { x: 130, y: 144 }, { x: 130, y: 166 }, { x: 62, y: 166 },
      { x: 62, y: 144 }, { x: 35, y: 144 }, { x: 35, y: 128 }, { x: 17, y: 128 },
      { x: 17, y: 67 }, { x: 35, y: 67 }, { x: 35, y: 44 }, { x: 62, y: 44 },
    ]],
    fans: [], beacon: { x: 96, y: 40 },
  },
]

export function towerProfile(variant: number): Profile {
  const profile = TOWERS[variant]
  if (!profile) throw new Error('Missing Downtown silhouette')
  return profile
}
