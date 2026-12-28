import { TAU } from '@/domain/config'
import { createGroundTileRandom, GROUND_TILE_SIZE, type GroundTile } from './groundTexture'

const FILM_START = { x: -0.99, y: -0.10 }
const FILM = {
  radius: { min: 25, spread: 31 },
  stretch: { min: 0.25, spread: 0.24 },
  density: 0.64,
  reach: 1.22,
  opacity: 0.095,
  columnSalt: 73_856_093,
  rowSalt: 19_349_663,
  salt: 0x01c51c,
  // Curved edges and an off-center fade give the film a broken silhouette.
  shape: [
    { first: { x: -0.76, y: -0.69 }, second: { x: -0.38, y: -0.81 }, end: { x: -0.14, y: -0.32 } },
    { first: { x: 0.13, y: 0.19 }, second: { x: 0.64, y: -0.46 }, end: { x: 1.05, y: -0.03 } },
    { first: { x: 0.54, y: -0.13 }, second: { x: 0.62, y: 0.61 }, end: { x: 0.18, y: 0.56 } },
    { first: { x: -0.28, y: 0.53 }, second: { x: -0.40, y: -0.03 }, end: FILM_START },
  ],
  stops: [
    { at: 0, color: '#8aabc000' },
    { at: 0.38, color: '#88b1a8' },
    { at: 0.62, color: '#c6b58bb8' },
    { at: 0.8, color: '#a6a0c880' },
    { at: 1, color: '#a6a0c800' },
  ],
}

interface OilSlick {
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly rotation: number
  readonly stretch: number
}

type FilmContext = Pick<CanvasRenderingContext2D, 'save' | 'translate' | 'rotate' | 'scale' |
  'createRadialGradient' | 'fillStyle' | 'globalAlpha' | 'fill' | 'restore'>

let filmOutline: Path2D | undefined

function getFilmOutline(): Path2D {
  if (filmOutline) return filmOutline
  const outline = new Path2D()
  outline.moveTo(FILM_START.x, FILM_START.y)
  for (const { first, second, end } of FILM.shape) {
    outline.bezierCurveTo(first.x, first.y, second.x, second.y, end.x, end.y)
  }
  outline.closePath()
  filmOutline = outline
  return outline
}

/** World-space clusters are deterministic across adjacent cached tiles.
 * A slick can extend over a tile boundary, so both tiles sample the same
 * neighboring seeds rather than restarting a local random pattern. */
export function harborOilSlicks(tile: Pick<GroundTile, 'x' | 'y'>): readonly OilSlick[] {
  const size = GROUND_TILE_SIZE
  const result: OilSlick[] = []
  for (let y = tile.y - 1; y <= tile.y + 1; y++) {
    for (let x = tile.x - 1; x <= tile.x + 1; x++) {
      const seed = Math.imul(x, FILM.columnSalt) ^ Math.imul(y, FILM.rowSalt)
      const random = createGroundTileRandom(seed, FILM.salt)
      if (random() > FILM.density) continue
      const cx = (x + random()) * size
      const cy = (y + random()) * size
      const radius = FILM.radius.min + random() * FILM.radius.spread
      const rotation = random() * TAU
      const stretch = FILM.stretch.min + random() * FILM.stretch.spread
      const reach = radius * FILM.reach
      if (cx + reach < tile.x * size || cx - reach > (tile.x + 1) * size ||
          cy + reach < tile.y * size || cy - reach > (tile.y + 1) * size) continue
      result.push({ x: cx, y: cy, radius, rotation, stretch })
    }
  }
  return result
}

/** A translucent surface film, baked inside the existing water clip. */
export function paintHarborOilSlicks(context: FilmContext, tile: Pick<GroundTile, 'x' | 'y'>): void {
  for (const slick of harborOilSlicks(tile)) {
    context.save()
    context.translate(slick.x, slick.y)
    context.rotate(slick.rotation)
    context.scale(slick.radius, slick.radius * slick.stretch)
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1)
    for (const { at, color } of FILM.stops) gradient.addColorStop(at, color)
    context.fillStyle = gradient
    context.globalAlpha = FILM.opacity
    context.fill(getFilmOutline())
    context.restore()
  }
}
