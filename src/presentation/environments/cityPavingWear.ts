import { createGroundDiffuseMask, GROUND_DIFFUSE_FIELD_SIZE, groundDiffusePixels, mixDiffuse, smoothDiffuse } from './groundDiffuseField'

export const CITY_PAVING_WEAR_SIZE = GROUND_DIFFUSE_FIELD_SIZE
const STONE = { red: 89, green: 83, blue: 75, minOpacity: .025, maxOpacity: .21 } as const
const OCTAVES = [
  { columns: 4, rows: 2, weight: .58, salt: 0xc171 },
  { columns: 8, rows: 4, weight: .29, salt: 0xc172 },
  { columns: 20, rows: 10, weight: .13, salt: 0xc173 },
] as const

/** Bake diffuse paving wear, not projected shadows. The small periodic field
 * is shared by the existing eight world-aligned ground frames. */
export function cityPavingWearPixels(): Uint8ClampedArray {
  return groundDiffusePixels(OCTAVES, wear => [
    STONE.red, STONE.green, STONE.blue, mixDiffuse(STONE.minOpacity, STONE.maxOpacity, smoothDiffuse(wear)),
  ])
}

export function createCityPavingWear(): HTMLCanvasElement {
  return createGroundDiffuseMask(cityPavingWearPixels())
}
