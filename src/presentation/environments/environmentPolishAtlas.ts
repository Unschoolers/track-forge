import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

/** Each sheet holds one kind of material in the same environment order. */
export const MATERIAL_CELLS = {
  grass: [0, 0], desert: [1, 0], cityscape: [0, 1], 'kids-room': [1, 1],
} as const satisfies Record<TrackEnvironmentId, readonly [number, number]>

export const MATERIAL_SIZE = { water: 512, slope: 512, summit: 512, bridge: 256, patch: 256 } as const
export const MEADOW_WATER_SIZE = 1024
export type MaterialSheet = keyof typeof MATERIAL_SIZE

export function validatePolishAtlas(material: MaterialSheet, width: number, height: number): void {
  const side = MATERIAL_SIZE[material] * 2
  if (width !== side || height !== side) throw new Error(`Unexpected ${material} atlas dimensions`)
}

export function validateMeadowWaterDimensions(width: number, height: number): void {
  if (width !== MEADOW_WATER_SIZE || height !== MEADOW_WATER_SIZE) throw new Error('Unexpected Meadow water dimensions')
}

// WebP chroma can bleed across the middle of a sheet. Keep the original
// texel scale and replace only the two inner border texels on each axis
// with the next clean strip from the same summit, once at extraction.
const CHROMA_BORDER = 2
function summitStrips(cell: number) {
  const size = MATERIAL_SIZE.summit
  const length = size - CHROMA_BORDER
  const interior = cell === 0 ? 0 : CHROMA_BORDER
  const edge = cell === 0 ? length : 0
  const clean = cell === 0 ? length - CHROMA_BORDER : CHROMA_BORDER
  return [
    { source: cell * size + interior, target: interior, length },
    { source: cell * size + clean, target: edge, length: CHROMA_BORDER },
  ]
}

export function drawSummitTile(
  context: Pick<CanvasRenderingContext2D, 'drawImage'>, sheet: CanvasImageSource, environment: TrackEnvironmentId,
): void {
  const [column, row] = MATERIAL_CELLS[environment]
  const rows = summitStrips(row)
  for (const x of summitStrips(column)) {
    for (const y of rows) {
      context.drawImage(sheet, x.source, y.source, x.length, y.length, x.target, y.target, x.length, y.length)
    }
  }
}
