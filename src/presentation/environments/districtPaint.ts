import { isMagentaPaint } from '../paintKey'
import { DISTRICT_CELL, houseLightsOn } from './districtCatalog'
import { CITY_SHEETS, type CitySheetFeature, lightDistrictWindows } from './districtSheet'
import { districtSheet } from './sceneryBitmapArt'

// Coefficients restore the keyed pigment over the shaded, weathered base.
// High values are allowed on sunlit tile ridges and reflective metal.
interface Pigment { red: number; green: number; blue: number }
const CLAY: Pigment = { red: 1.03, green: .34, blue: .1 }
const SLATE: Pigment = { red: .21, green: .37, blue: .57 }
const COPPER: Pigment = { red: .1, green: .55, blue: .49 }
const OCHRE: Pigment = { red: 1, green: .64, blue: .17 }
const RUST: Pigment = { red: .93, green: .22, blue: .12 }
const MOSS: Pigment = { red: .29, green: .45, blue: .23 }
const ZINC: Pigment = { red: .48, green: .52, blue: .57 }
const IVORY: Pigment = { red: .86, green: .78, blue: .58 }
const MARINE: Pigment = { red: .08, green: .41, blue: .54 }
const TIMBER: Pigment = { red: .89, green: .52, blue: .22 }
const PALETTES = {
  'city-bench': [TIMBER, COPPER, MOSS, CLAY, MARINE, OCHRE],
  'city-festival': [RUST, MARINE, OCHRE, COPPER, SLATE, CLAY],
  'old-town-block': [CLAY, SLATE, COPPER, RUST, OCHRE, MOSS],
  'downtown-block': [IVORY, MARINE, COPPER, ZINC, OCHRE, SLATE],
  'freight-block': [MARINE, RUST, OCHRE, COPPER, SLATE, IVORY],
} satisfies Record<CitySheetFeature, readonly Pigment[]>
const STRIDE = 4
const BLUE = 2
const STACKS = Object.values({ red: 36, blue: 63, center: 104, end: 151 })
const FINISH_PAIR = 2
const HALF = .5
const CONTAINER_YARD = 0
const PATINA = 2
const ZINC_TANK = 3
const AGED_ROOFS = { mansard: 1, gable: 6 }

function districtPigment(feature: CitySheetFeature, variant: number, finish: number): Pigment {
  if (feature === 'old-town-block' && (variant === AGED_ROOFS.mansard || variant === AGED_ROOFS.gable)) return finish % FINISH_PAIR ? SLATE : ZINC
  if (feature === 'old-town-block' && variant === PATINA) return finish % FINISH_PAIR ? COPPER : MOSS
  if (feature === 'freight-block' && variant === ZINC_TANK) return finish % FINISH_PAIR ? IVORY : ZINC
  const pigment = PALETTES[feature][finish]
  if (!pigment) throw new Error('Unknown district finish')
  return pigment
}

function cargoColors(finish: number): Pigment[] {
  const palette = PALETTES['freight-block']
  let bay = 0
  return Array.from({ length: DISTRICT_CELL }, (_, x) => {
    if (x === STACKS[bay]) bay++
    return palette[(finish + bay) % palette.length] ?? ZINC
  })
}

const CARGO = PALETTES['freight-block'].map((_, finish) => cargoColors(finish))

export function paintDistrictPixels(data: Uint8ClampedArray, feature: CitySheetFeature, variant: number, finish: number): void {
  const color = districtPigment(feature, variant, finish)
  const bays = feature === 'freight-block' && variant === CONTAINER_YARD ? CARGO[finish] : undefined
  for (let i = 0; i < data.length; i += STRIDE) {
    const red = data[i] ?? 0, green = data[i + 1] ?? 0, blue = data[i + BLUE] ?? 0
    // WebP blends the key into nearby stone at the edge of a paint panel.
    // Only consume the pink component there, keeping warm rust and blue glass.
    const fringe = Math.min(red, blue) - green
    if (fringe <= 0) continue
    const pigment = bays?.[i / STRIDE % DISTRICT_CELL] ?? color
    const range = isMagentaPaint(red, green, blue) ? (red + blue) * HALF - green : fringe
    data[i] = green + range * pigment.red
    data[i + 1] = green + range * pigment.green
    data[i + BLUE] = green + range * pigment.blue
  }
}

const swatches = new Map<number, CanvasRenderingContext2D>()
function mixingSurface(size: number): CanvasRenderingContext2D {
  const existing = swatches.get(size)
  if (existing) return existing
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('District paint needs a 2D canvas')
  swatches.set(size, context)
  return context
}

/** Only called when building an uncached zone stamp. The caller immediately
 * copies the scratch cell so we never retain six copies of each atlas. */
export function mixDistrictCell(feature: CitySheetFeature, variant: number, finish: number, night: boolean): HTMLCanvasElement {
  const { columns, cell: size } = CITY_SHEETS[feature]
  const left = variant % columns * size
  const top = Math.floor(variant / columns) * size
  const ctx = mixingSurface(size)
  ctx.clearRect(0, 0, size, size)
  ctx.drawImage(districtSheet(feature), left, top, size, size, 0, 0, size, size)
  const image = ctx.getImageData(0, 0, size, size)
  paintDistrictPixels(image.data, feature, variant, finish)
  if (night) lightDistrictWindows(image, feature, variant, feature !== 'old-town-block' || houseLightsOn(variant, finish))
  ctx.putImageData(image, 0, 0)
  return ctx.canvas
}
