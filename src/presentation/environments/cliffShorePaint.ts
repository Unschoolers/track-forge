import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from './groundTexture'
import type { EnvironmentBitmapArt } from './meadowBitmapArt'
import { shorelineVariation } from './shorelineMaterials'
import { terrainPattern, type BankSegment, type TerrainBitmapItem } from './terrainBitmapPrimitives'

interface ShorePaint {
  readonly context: CanvasRenderingContext2D
  readonly rock: CanvasPattern
  readonly night: boolean
  readonly foam: string
  readonly frost: boolean
}

const FROST_COVER = 0.53
const shadow = WORLD_LIGHTING.sunShadowDirection
const SEED = { scale: 8, x: 73_856_093, y: 19_349_663, salt: 0x7bc4 }
const WARP = {
  swellX: { amplitude: 2.6, along: 0.081, across: 0.036 },
  grainX: { amplitude: 1.5, along: 0.53, across: -0.37 },
  swellY: { amplitude: 2.5, along: 0.094, across: -0.042 },
  grainY: { amplitude: 1.3, along: 0.47, across: 0.34 },
}
// World-unit widths keep the wet edge and its shadow inside the terrain tile padding.
const CONTACT = {
  shallows: { width: 26, alpha: 0.09 }, shadow: { width: 21, alpha: 0.19 },
  submerged: { width: 16, alpha: 0.44 }, wet: { width: 13, day: 0.36, night: 0.63 },
}
const ROCK = {
  sides: 7, angleJitter: 0.42, minScale: 0.68, scaleRange: 0.47,
  minRadius: 5, radiusRange: 5, relief: 2, minReach: 1.5, reachRange: 3.25,
  baseHeight: 1.2, heightRatio: 0.2, shadowRatio: 1.4, bevel: -0.8,
  pebbleChance: 0.47, minPebble: 1.4, pebbleRange: 2.2,
}
const OPACITY = {
  cast: 0.37, wall: 0.63, bevel: 0.29, nightBevel: 0.14, stone: 0.92, damp: 0.16, nightDamp: 0.61,
}
const SPRAY = {
  chance: 0.68, gap: 3.5, count: 9, length: 7, width: 3, lead: 3,
  minRadius: 0.23, radiusRange: 0.54, stretch: 1.7,
  day: 0.59, night: 0.24, minOpacity: 0.55, opacityRange: 0.45,
}

/** Every offset is a function of world position. Neighboring tiles evaluate
 * identical ledges, including at negative coordinates and inside islands. */
function weatheredPoint({ x, y }: Vector2): Vector2 {
  const { swellX, grainX, swellY, grainY } = WARP
  return {
    x: x + swellX.amplitude * Math.sin(swellX.along * y + swellX.across * x) + grainX.amplitude * Math.cos(grainX.along * y + grainX.across * x),
    y: y + swellY.amplitude * Math.cos(swellY.along * x + swellY.across * y) + grainY.amplitude * Math.sin(grainY.along * x + grainY.across * y),
  }
}

function wetFoot({ context, night, rock }: ShorePaint, shore: readonly BankSegment[]): void {
  const line = new Path2D()
  for (const segment of shore) {
    const a = weatheredPoint(segment.start), b = weatheredPoint(segment.end)
    line.moveTo(a.x, a.y)
    line.lineTo(b.x, b.y)
  }
  context.lineCap = 'round'
  const band = (width: number, color: string | CanvasPattern, alpha: number) => {
    context.lineWidth = width
    context.strokeStyle = color
    context.globalAlpha = alpha
    context.stroke(line)
  }
  const { shallows, shadow, submerged, wet } = CONTACT
  band(shallows.width, '#09262c', shallows.alpha)
  band(shadow.width, '#0b2824', shadow.alpha)
  band(submerged.width, rock, submerged.alpha)
  band(wet.width, '#052425', night ? wet.night : wet.day)
}

function outcrop(centre: Vector2, radius: number, random: () => number): Path2D {
  const path = new Path2D()
  const start = random() * TAU
  for (let i = 0; i < ROCK.sides; i++) {
    const angle = start + (i + random() * ROCK.angleJitter) * TAU / ROCK.sides
    const reach = radius * (ROCK.minScale + random() * ROCK.scaleRange)
    path.lineTo(centre.x + Math.cos(angle) * reach, centre.y + Math.sin(angle) * reach)
  }
  path.closePath()
  return path
}

function paintStone({ context, rock, night, frost }: ShorePaint, shape: Path2D, height: number): void {
  const layer = (offset: number, fill: string | CanvasPattern, alpha: number) => {
    context.save()
    context.translate(shadow.x * offset, shadow.y * offset)
    context.fillStyle = fill
    context.globalAlpha = alpha
    context.fill(shape)
    context.restore()
  }
  layer(height * ROCK.shadowRatio, '#071719', OPACITY.cast)
  layer(height, '#152125', OPACITY.wall)
  layer(ROCK.bevel, '#fff4ce', night ? OPACITY.nightBevel : OPACITY.bevel)
  layer(0, rock, OPACITY.stone)
  if (frost) layer(0, night ? '#769dc9' : '#e2f2ff', FROST_COVER)
  else layer(0, '#041722', night ? OPACITY.nightDamp : OPACITY.damp)
}

function paintSpray({ context, foam, night }: ShorePaint, point: Vector2, normal: Vector2, random: () => number): void {
  context.fillStyle = foam
  context.save()
  context.translate(point.x, point.y)
  context.rotate(Math.atan2(normal.x, -normal.y))
  context.beginPath()
  for (let i = 0; i < SPRAY.count; i++) {
    const x = random() * SPRAY.length - SPRAY.lead, y = random() * SPRAY.width - 1
    const r = SPRAY.minRadius + random() * SPRAY.radiusRange
    context.moveTo(x + r * SPRAY.stretch, y)
    context.ellipse(x, y, r * SPRAY.stretch, r, 0, 0, TAU)
  }
  context.globalAlpha = (night ? SPRAY.night : SPRAY.day) * (SPRAY.minOpacity + SPRAY.opacityRange * random())
  context.fill()
  context.restore()
}

function paintLedge(paint: ShorePaint, { start, end }: BankSegment): void {
  const random = createGroundTileRandom(Math.imul(Math.round(start.x * SEED.scale), SEED.x) ^
    Math.imul(Math.round(start.y * SEED.scale), SEED.y), SEED.salt)
  const run = Math.hypot(end.x - start.x, end.y - start.y)
  const nx = (end.y - start.y) / run, ny = (start.x - end.x) / run
  const base = weatheredPoint(start)
  const variation = shorelineVariation(start.x, start.y)
  const offset = (amount: number) => ({ x: base.x + nx * amount, y: base.y + ny * amount })
  const radius = ROCK.minRadius + ROCK.radiusRange * random() + variation * ROCK.relief
  const reach = ROCK.minReach + random() * ROCK.reachRange
  if (random() < SPRAY.chance) paintSpray(paint, offset(reach + SPRAY.gap), { x: nx, y: ny }, random)
  paintStone(paint, outcrop(offset(reach - radius), radius, random), ROCK.baseHeight + ROCK.heightRatio * radius)
  if (random() < ROCK.pebbleChance) {
    const size = ROCK.minPebble + random() * ROCK.pebbleRange
    paintStone(paint, outcrop(offset(reach + 1), size, random), 1)
  }
}

export function paintCliffShore(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], art: EnvironmentBitmapArt, night: boolean, frost = false): void {
  if (!art.terrainPalette.shoreDetails) return
  const shore: BankSegment[] = []
  for (const item of items) if (item.kind === 'cliff-shore') shore.push(item.segment)
  if (!shore.length) return
  const rock = terrainPattern(context, art.elevationMaterials[1].slope)
  const paint = { context, rock, night, frost, foam: art.terrainPalette.contact }
  context.save()
  wetFoot(paint, shore)
  for (const segment of shore) paintLedge(paint, segment)
  context.restore()
}
