import { PAINT_TILE_SIZE, type GrassMaterial } from '../src/domain/track/texturePaint'
import { mixDiffuse, smoothDiffuse } from '../src/presentation/environments/groundDiffuseField'
import { createGroundTileRandom } from '../src/presentation/environments/groundTexture'

const TEXTELS_PER_WORLD_UNIT = 4
const TILE = PAINT_TILE_SIZE * TEXTELS_PER_WORLD_UNIT
const STAMP = 48
const MIDPOINT = 0.5
const MID = STAMP * MIDPOINT
const COLUMNS = 8
const ROWS = 5
const STAMP_COUNT = COLUMNS * ROWS
const SALT = 0x147a9c
const RGBA = { stride: 4, green: 1, blue: 2, alpha: 3, opaque: 255 }
const TAU = Math.PI + Math.PI

type Random = () => number
type Point = { x: number; y: number }
type StampPainter = (context: CanvasRenderingContext2D, random: Random, index: number) => void
type PatchNoise = { salt: number; broadCells: number; fringeCells: number; fringeBlend: number }

const GROUND_ART = {
  0: { red: 146, green: 114, blue: 65, shade: 25, grain: 15 },
  1: { red: 108, green: 77, blue: 52, shade: 20, grain: 24 },
  2: { red: 102, green: 92, blue: 77, shade: 20, grain: 15 },
} as const satisfies Record<GrassMaterial, Record<'red' | 'green' | 'blue' | 'shade' | 'grain', number>>

const GROUND_NOISE = {
  mottlingCells: 7,
  flecks: { cells: 30, contrast: 19 },
  fines: { cells: 124, contrast: 16 },
  blueContrast: 0.72,
}

const STRAW_COLORS = [
  { root: '#8b692f', light: '#ceab65' },
  { root: '#9e773c', light: '#ddbb73' },
  { root: '#805e38', light: '#be975a' },
  { root: '#917a41', light: '#c8aa69' },
  { root: '#a28042', light: '#e4c384' },
  { root: '#786e3e', light: '#ac9f61' },
] as const

const SOIL_CLAY = [
  { dark: '#594332', surface: '#856345', rim: '#96724e' },
  { dark: '#614330', surface: '#90684b', rim: '#a37a57' },
  { dark: '#50392b', surface: '#75553d', rim: '#8c6748' },
  { dark: '#604f3c', surface: '#988469', rim: '#ad977a' },
  { dark: '#4f4134', surface: '#796350', rim: '#92765a' },
] as const

const GRAVEL_STONE = [
  { dark: '#625d52', surface: '#928d80', rim: '#b4b0a5' },
  { dark: '#534f49', surface: '#817d75', rim: '#a09b91' },
  { dark: '#71665a', surface: '#a29683', rim: '#c6b9a5' },
  { dark: '#58554d', surface: '#87867a', rim: '#adaba0' },
  { dark: '#827769', surface: '#b7ae9b', rim: '#d4cbb7' },
  { dark: '#665748', surface: '#93816d', rim: '#b5a48e' },
] as const

type StonePalette = typeof SOIL_CLAY | typeof GRAVEL_STONE

function surface(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable for Grass paint materials')
  return context
}

function cyclicNoise(cells: number, random: Random) {
  const values = new Float32Array(cells * cells).map(() => random() - MIDPOINT)
  // Pixel centers sample the same periodic field on both sides of the join.
  const axes = Array.from({ length: TILE }, (_, pixel) => {
    const position = (pixel + MIDPOINT) * cells / TILE
    const index = Math.floor(position)
    return { from: index, to: (index + 1) % cells, blend: smoothDiffuse(position - index) }
  })
  return (x: number, y: number) => {
    const a = axes[x]
    const b = axes[y]
    if (!a || !b) return 0
    const row = b.from * cells
    const next = b.to * cells
    return mixDiffuse(
      mixDiffuse(values[row + a.from] ?? 0, values[row + a.to] ?? 0, a.blend),
      mixDiffuse(values[next + a.from] ?? 0, values[next + a.to] ?? 0, a.blend),
      b.blend,
    )
  }
}

function periodicPatches(id: GrassMaterial, { salt, broadCells, fringeCells, fringeBlend }: PatchNoise) {
  const random = createGroundTileRandom(id, salt)
  const broad = cyclicNoise(broadCells, random)
  const fringe = cyclicNoise(fringeCells, random)
  return (x: number, y: number) => mixDiffuse(broad(x, y), fringe(x, y), fringeBlend)
}

function paintGround(context: CanvasRenderingContext2D, id: GrassMaterial, random: Random): void {
  const image = context.createImageData(TILE, TILE)
  const noise = GROUND_NOISE
  const mottling = cyclicNoise(noise.mottlingCells, random)
  const flecks = cyclicNoise(noise.flecks.cells, random)
  const fines = cyclicNoise(noise.fines.cells, random)
  const { red, green, blue, shade, grain: grainAmount } = GROUND_ART[id]
  let offset = 0
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const tint = mottling(x, y) * shade + flecks(x, y) * noise.flecks.contrast + fines(x, y) * noise.fines.contrast
      const grain = (random() - MIDPOINT) * grainAmount
      image.data[offset] = red + tint + grain
      image.data[offset + RGBA.green] = green + tint + grain
      image.data[offset + RGBA.blue] = blue + tint * noise.blueContrast + grain
      image.data[offset + RGBA.alpha] = RGBA.opaque
      offset += RGBA.stride
    }
  }
  context.putImageData(image, 0, 0)
}

function makeAtlas(paint: StampPainter, random: Random): HTMLCanvasElement {
  const atlas = surface(COLUMNS * STAMP, ROWS * STAMP)
  for (let i = 0; i < STAMP_COUNT; i++) {
    atlas.save()
    atlas.translate(i % COLUMNS * STAMP + MID, Math.floor(i / COLUMNS) * STAMP + MID)
    paint(atlas, random, i)
    atlas.restore()
  }
  return atlas.canvas
}

function wrappedOffset(start: number, size: number): number {
  if (start < 0) return TILE
  return start + size > TILE ? -TILE : 0
}

function drawStamp(context: CanvasRenderingContext2D, atlas: HTMLCanvasElement, index: number, point: Point, size: number): void {
  const sx = index % COLUMNS * STAMP
  const sy = Math.floor(index / COLUMNS) * STAMP
  const x = point.x - size * MIDPOINT
  const y = point.y - size * MIDPOINT
  const dx = wrappedOffset(x, size)
  const dy = wrappedOffset(y, size)
  context.drawImage(atlas, sx, sy, STAMP, STAMP, x, y, size, size)
  if (dx) context.drawImage(atlas, sx, sy, STAMP, STAMP, x + dx, y, size, size)
  if (dy) context.drawImage(atlas, sx, sy, STAMP, STAMP, x, y + dy, size, size)
  if (dx && dy) context.drawImage(atlas, sx, sy, STAMP, STAMP, x + dx, y + dy, size, size)
}

interface Scatter {
  count: number
  min: number
  range: number
  density?: (point: Point) => number
}

const SCATTER_SIZE_BIAS = 2

function scatter(context: CanvasRenderingContext2D, atlas: HTMLCanvasElement, random: Random, layer: Scatter): void {
  for (let i = 0; i < layer.count; i++) {
    const center = { x: random() * TILE, y: random() * TILE }
    if (layer.density && random() >= layer.density(center)) continue
    const size = layer.min + random() ** SCATTER_SIZE_BIAS * layer.range
    drawStamp(context, atlas, Math.floor(random() * STAMP_COUNT), center, size)
  }
}

const BLADE = {
  length: { min: 0.4, range: 0.6 },
  rootSpread: { x: 7, y: 6 },
  lean: { x: 2.5, y: -1 },
  aspect: 0.8,
  width: { min: 0.7, range: 1.5 },
  leadingEdge: 0.62,
  trailingEdge: { reach: 0.47, width: 0.6, lift: 0.6 },
}

function tuftBlades(context: CanvasRenderingContext2D, random: Random, count: number, scale: number): void {
  const { length, rootSpread, lean, aspect, width, leadingEdge, trailingEdge } = BLADE
  context.beginPath()
  for (let i = 0; i < count; i++) {
    const angle = random() * TAU
    const bladeLength = scale * (length.min + random() * length.range)
    const rootX = (random() - MIDPOINT) * rootSpread.x
    const rootY = (random() - MIDPOINT) * rootSpread.y
    const tipX = rootX + Math.cos(angle) * bladeLength + lean.x
    const tipY = rootY + Math.sin(angle) * bladeLength * aspect + lean.y
    const bladeWidth = width.min + random() * width.range
    context.moveTo(rootX - bladeWidth, rootY + bladeWidth)
    context.quadraticCurveTo(mixDiffuse(rootX, tipX, leadingEdge), rootY, tipX, tipY)
    context.quadraticCurveTo(
      mixDiffuse(rootX, tipX, trailingEdge.reach) + bladeWidth * trailingEdge.width,
      mixDiffuse(rootY, tipY, trailingEdge.lift), rootX + bladeWidth, rootY - bladeWidth,
    )
    context.closePath()
  }
  context.fill()
}

const TUFT = {
  shadow: { color: 'rgba(73, 54, 26, 0.25)', x: 2, y: 2, radiusX: 8, radiusY: 4, sizeVariation: 3, angle: 0.35 },
  roots: { count: 9, length: 13 },
  tips: { count: 6, length: 18 },
}

function paintTuft(context: CanvasRenderingContext2D, random: Random, index: number): void {
  const shade = STRAW_COLORS[index % STRAW_COLORS.length] ?? STRAW_COLORS[0]
  const { shadow, roots, tips } = TUFT
  context.fillStyle = shadow.color
  context.beginPath()
  context.ellipse(shadow.x, shadow.y, shadow.radiusX + random() * shadow.sizeVariation,
    shadow.radiusY + random() * shadow.sizeVariation, shadow.angle, 0, TAU)
  context.fill()
  context.fillStyle = shade.root
  tuftBlades(context, random, roots.count, roots.length)
  context.fillStyle = shade.light
  tuftBlades(context, random, tips.count, tips.length)
}

function wrap(position: number): number {
  return (position + TILE) % TILE
}

const STRAW_ART = {
  scatteredTufts: { count: 7_500, min: 13, range: 32 },
  patches: { count: 88, tufts: 28, aspect: 0.8, spread: { min: 22, range: 62 }, size: { min: 18, range: 27 } },
  mottling: {
    salt: 0x9d45a1,
    broadCells: 8,
    fringeCells: 21,
    fringeBlend: 0.31,
    amber: { red: 37, green: 16, blue: -8 },
    olive: { red: -59, green: 6, blue: -10 },
  },
}

function tintStraw(context: CanvasRenderingContext2D): void {
  const { amber, olive } = STRAW_ART.mottling
  const patches = periodicPatches(0, STRAW_ART.mottling)
  const image = context.getImageData(0, 0, TILE, TILE)
  const { data } = image
  let offset = 0
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const tone = patches(x, y)
      const gold = Math.max(0, tone)
      const green = Math.max(0, -tone)
      data[offset] = (data[offset] ?? 0) + gold * amber.red + green * olive.red
      data[offset + RGBA.green] = (data[offset + RGBA.green] ?? 0) + gold * amber.green + green * olive.green
      data[offset + RGBA.blue] = (data[offset + RGBA.blue] ?? 0) + gold * amber.blue + green * olive.blue
      offset += RGBA.stride
    }
  }
  context.putImageData(image, 0, 0)
}

function paintStraw(context: CanvasRenderingContext2D, random: Random): void {
  const tufts = makeAtlas(paintTuft, random)
  const { scatteredTufts, patches } = STRAW_ART
  scatter(context, tufts, random, scatteredTufts)
  for (let patch = 0; patch < patches.count; patch++) {
    const centerX = random() * TILE
    const centerY = random() * TILE
    const spread = patches.spread.min + random() * patches.spread.range
    for (let tuft = 0; tuft < patches.tufts; tuft++) {
      const x = wrap(centerX + (random() + random() - 1) * spread)
      const y = wrap(centerY + (random() + random() - 1) * spread * patches.aspect)
      const size = patches.size.min + random() * patches.size.range
      drawStamp(context, tufts, Math.floor(random() * STAMP_COUNT), { x, y }, size)
    }
  }
  tintStraw(context)
}

function polygon(context: CanvasRenderingContext2D, first: Point, ...rest: Point[]): void {
  context.beginPath()
  context.moveTo(first.x, first.y)
  for (const point of rest) context.lineTo(point.x, point.y)
  context.closePath()
  context.fill()
}

const STONE_CORNERS = { east: 0, southeast: 1, southwest: 2, west: 3, northwest: 4, northeast: 5 }
const STONE_CORNER_COUNT = Object.keys(STONE_CORNERS).length
const STONE = {
  radius: { min: 11, range: 7 },
  angleJitter: 0.68,
  aspect: { min: 0.6, range: 0.43 },
  ridgeSpread: { x: 11, y: 9 },
  shadow: { color: 'rgba(41, 33, 25, 0.35)', x: 2.5, y: 3.5 },
  rimOpacity: { min: 0.60, range: 0.34 },
  chipPosition: 0.24,
}

function stoneCorner(corner: number, aspect: number, random: Random): Point {
  const angle = TAU * corner / STONE_CORNER_COUNT
  const radius = STONE.radius.min + random() * STONE.radius.range
  const direction = angle + (random() - MIDPOINT) * STONE.angleJitter
  return { x: Math.cos(direction) * radius, y: Math.sin(direction) * radius * aspect }
}

function paintStone(context: CanvasRenderingContext2D, random: Random, index: number, palette: StonePalette): void {
  const color = palette[index % palette.length] ?? palette[0]
  const { ridgeSpread, shadow, rimOpacity, chipPosition } = STONE
  const aspect = STONE.aspect.min + random() * STONE.aspect.range
  const east = stoneCorner(STONE_CORNERS.east, aspect, random)
  const southeast = stoneCorner(STONE_CORNERS.southeast, aspect, random)
  const southwest = stoneCorner(STONE_CORNERS.southwest, aspect, random)
  const west = stoneCorner(STONE_CORNERS.west, aspect, random)
  const northwest = stoneCorner(STONE_CORNERS.northwest, aspect, random)
  const northeast = stoneCorner(STONE_CORNERS.northeast, aspect, random)
  const ridge = { x: (random() - MIDPOINT) * ridgeSpread.x, y: (random() - MIDPOINT) * ridgeSpread.y }

  context.fillStyle = shadow.color
  context.translate(shadow.x, shadow.y)
  polygon(context, east, southeast, southwest, west, northwest, northeast)
  context.translate(-shadow.x, -shadow.y)
  context.fillStyle = color.dark
  polygon(context, east, southeast, southwest, west, northwest, northeast)
  context.fillStyle = color.surface
  polygon(context, west, northwest, northeast, east, ridge, southwest)
  context.globalAlpha = rimOpacity.min + random() * rimOpacity.range
  context.fillStyle = color.rim
  const chip = {
    x: mixDiffuse(northeast.x, east.x, chipPosition),
    y: mixDiffuse(northeast.y, east.y, chipPosition),
  }
  polygon(context, west, northwest, northeast, chip, ridge)
}

const GRAVEL_ART = {
  material: 2,
  beds: { salt: 0x78bda2, broadCells: 8, fringeCells: 23, fringeBlend: 0.37, low: -0.19, high: 0.2, minimum: 0.04 },
  chips: { count: 8_200, min: 5, range: 17 },
  pebbles: { count: 3_300, min: 12, range: 21 },
} as const

function gravelDensity() {
  const { low, high, minimum } = GRAVEL_ART.beds
  const patches = periodicPatches(GRAVEL_ART.material, GRAVEL_ART.beds)
  return (point: Point): number => {
    const bed = patches(Math.floor(point.x), Math.floor(point.y))
    const density = Math.max(0, Math.min(1, (bed - low) / (high - low)))
    return mixDiffuse(minimum, 1, smoothDiffuse(density))
  }
}

function paintDetails(context: CanvasRenderingContext2D, id: GrassMaterial, random: Random): void {
  if (id === 0) {
    paintStraw(context, random)
    return
  }
  const palette = id === 1 ? SOIL_CLAY : GRAVEL_STONE
  const stones = makeAtlas((target, rng, index) => paintStone(target, rng, index, palette), random)
  if (id === 1) {
    scatter(context, stones, random, { count: 4_000, min: 3, range: 12 })
    scatter(context, stones, random, { count: 1_400, min: 7, range: 24 })
    return
  }
  const density = gravelDensity()
  scatter(context, stones, random, { ...GRAVEL_ART.chips, density })
  scatter(context, stones, random, { ...GRAVEL_ART.pebbles, density })
}

/** Offline periodic art at four pixels per world unit. */
export function grassPaintMaterial(id: GrassMaterial): HTMLCanvasElement {
  const context = surface(TILE, TILE)
  const random = createGroundTileRandom(id, SALT)
  paintGround(context, id, random)
  paintDetails(context, id, random)
  return context.canvas
}
