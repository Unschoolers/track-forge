// Author in a 420 x 560 reference frame. UVs address the entire uncropped source.
type Point = readonly [number, number]
type Eye = readonly [x: number, y: number, radius: number, slope: number]
export type ChestJoint = readonly [x: number, y: number, radius: number, strength: number]
export interface RacerRig {
  readonly hip: Point
  readonly neck: Point
  readonly head: Point
  readonly eyes: readonly Eye[]
  readonly chest?: readonly ChestJoint[]
  readonly hair: Point
  readonly reach: Point
  readonly prop: Point
  readonly direction: 1 | -1
  readonly gesture: Point
  readonly lift: number
}

export const racerRigs = {
  'src/assets/avatars/s1-red.webp': {
    hip: [210, 231], neck: [211, 82], head: [201, 43], eyes: [[184, 50, 7, -0.59], [206, 38, 8, -0.4]],
    chest: [[214, 133, 25, 0.45], [248, 140, 20, 0.45]],
    hair: [150, 41], reach: [96, 81], prop: [298, 206], direction: 1, gesture: [-13, -11], lift: 3,
  },
  'src/assets/avatars/s1-yellow-legendary.webp': {
    hip: [211, 247], neck: [219, 120], head: [217, 72], eyes: [[231, 72, 10, -0.45]],
    chest: [[193, 169, 25, 0.45], [241, 168, 25, 0.45]],
    hair: [137, 93], reach: [97, 142], prop: [329, 142], direction: -1, gesture: [-7, 7], lift: 5,
  },
  'src/assets/seasonal/winter-legends-2026/cards/legendary/blue.webp': {
    hip: [202, 389], neck: [225, 159], head: [199, 85], eyes: [[176, 99, 8, -0.55], [205, 79, 13, -0.57]],
    chest: [[205, 241, 34, 0.45], [269, 224, 28, 0.45]],
    hair: [104, 75], reach: [125, 132], prop: [312, 277], direction: 1, gesture: [-5, -4], lift: 14,
  },
} as const satisfies Record<string, RacerRig>
