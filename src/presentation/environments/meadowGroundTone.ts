import { createGroundDiffuseMask, groundDiffusePixels, mixDiffuse, smoothDiffuse } from './groundDiffuseField'

const OCTAVES = [
  { columns: 4, rows: 2, weight: .50, salt: 0xa8f0 },
  { columns: 8, rows: 4, weight: .31, salt: 0x1d3b },
  { columns: 20, rows: 10, weight: .19, salt: 0x42a7 },
] as const
const MOSS = { red: 42, green: 76, blue: 45, opacity: .50 } as const
const DRY_GRASS = { red: 151, green: 149, blue: 87, opacity: .28 } as const
const TONE_RANGE = { min: .23, max: .77 } as const

/** Bake irregular soil/vegetation color differences into the existing ground
 * frames. The diffuse source supplies photographed grass detail; no fake
 * canopy shadow or extra world object. */
export function meadowGroundTonePixels(): Uint8ClampedArray {
  return groundDiffusePixels(OCTAVES, noise => {
    const t = smoothDiffuse(Math.max(0, Math.min(1, (noise - TONE_RANGE.min) / (TONE_RANGE.max - TONE_RANGE.min))))
    return [
      mixDiffuse(MOSS.red, DRY_GRASS.red, t),
      mixDiffuse(MOSS.green, DRY_GRASS.green, t),
      mixDiffuse(MOSS.blue, DRY_GRASS.blue, t),
      mixDiffuse(MOSS.opacity, DRY_GRASS.opacity, t),
    ]
  })
}

export function createMeadowGroundTone(): HTMLCanvasElement {
  return createGroundDiffuseMask(meadowGroundTonePixels())
}
