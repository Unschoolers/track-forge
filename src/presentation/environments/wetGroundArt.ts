import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { createGroundTileRandom, GROUND_TILE_SIZE } from './groundTexture'

interface WetGroundTheme {
  readonly damp: string
  readonly water: string
  readonly reflection: string
  readonly size: readonly [number, number]
  readonly angle: number
  readonly sheen: number
}

const WET_GROUND = {
  grass: { damp: '#132b21', water: '#10221f', reflection: '#b3c7bd', size: [23, 14], angle: -.3, sheen: .30 },
  desert: { damp: '#4a2b21', water: '#3b261f', reflection: '#d6bba6', size: [29, 9], angle: 1.1, sheen: .36 },
  cityscape: { damp: '#172c38', water: '#162230', reflection: '#c0d2dc', size: [27, 16], angle: -.1, sheen: .47 },
  'kids-room': { damp: '#181332', water: '#171831', reflection: '#c1b4da', size: [21, 12], angle: .48, sheen: .24 },
} as const satisfies Record<TrackEnvironmentId, WetGroundTheme>

const TAU = Math.PI * 2
const CONTOUR_STEPS = 16

function tracePuddle(context: CanvasRenderingContext2D, random: () => number, width: number, height: number): void {
  const points = Array.from({ length: CONTOUR_STEPS }, (_, i) => {
    const angle = i * TAU / CONTOUR_STEPS
    const reach = .48 + random() * .52
    return { x: Math.cos(angle) * width * reach, y: Math.sin(angle) * height * reach }
  })
  const last = points.at(-1)
  const first = points[0]
  if (!first || !last) throw new Error('Missing puddle outline')
  context.beginPath()
  context.moveTo((first.x + last.x) / 2, (first.y + last.y) / 2)
  for (const [i, point] of points.entries()) {
    const next = points[i + 1] ?? first
    context.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2)
  }
  context.closePath()
}

function paintSheen(context: CanvasRenderingContext2D, random: () => number, width: number, height: number): void {
  const x = (random() - .5) * width
  const y = (random() - .5) * height
  const reach = width * (.12 + random() * .39)
  const rise = .4 + random() * .8
  context.beginPath()
  context.moveTo(x - reach, y)
  context.quadraticCurveTo(x, y - rise, x + reach, y + .35)
  context.quadraticCurveTo(x, y + rise, x - reach, y)
  context.fill()
}

interface FilmBounds { readonly width: number; readonly height: number; readonly exposure: number }

function paintPuddleFilm(context: CanvasRenderingContext2D, theme: WetGroundTheme, random: () => number, film: FilmBounds): void {
  const { width, height, exposure } = film
  context.globalAlpha = exposure * .30
  context.fillStyle = theme.water
  context.fill()
  context.save()
  context.clip()
  const sky = context.createLinearGradient(0, -height, width * .36, height)
  sky.addColorStop(0, `${theme.reflection}45`)
  sky.addColorStop(.17, `${theme.reflection}00`)
  sky.addColorStop(.38, `${theme.reflection}25`)
  sky.addColorStop(.55, `${theme.reflection}00`)
  sky.addColorStop(.86, `${theme.reflection}15`)
  sky.addColorStop(1, `${theme.reflection}56`)
  context.globalAlpha = theme.sheen * exposure
  context.fillStyle = sky
  context.fillRect(-width, -height, width * 2, height * 2)
  context.fillStyle = theme.reflection
  for (let i = 0; i < 3; i++) paintSheen(context, random, width, height)
  context.restore()
}

function paintPuddle(context: CanvasRenderingContext2D, theme: WetGroundTheme, random: () => number, exposure: number): void {
  const scale = .55 + random() * .55
  const width = theme.size[0] * scale
  const height = theme.size[1] * (.57 + random() * .64)
  context.rotate(theme.angle + (random() - .5) * 1.08)
  const damp = context.createRadialGradient(0, 0, width * .24, 0, 0, width * 1.20)
  damp.addColorStop(0, theme.damp)
  damp.addColorStop(1, `${theme.damp}00`)
  context.fillStyle = damp
  context.globalAlpha = .49
  context.fillRect(-width * 1.20, -width * 1.20, width * 2.40, width * 2.40)
  tracePuddle(context, random, width, height)
  paintPuddleFilm(context, theme, random, { width, height, exposure })
  context.translate(width * (.75 + random() * .27), (random() - .5) * height)
  const satelliteWidth = width * .32
  const satelliteHeight = height * .48
  tracePuddle(context, random, satelliteWidth, satelliteHeight)
  paintPuddleFilm(context, theme, random, { width: satelliteWidth, height: satelliteHeight, exposure })
}

interface WetGroundTile {
  readonly environment: TrackEnvironmentId
  readonly variant: number
  readonly night: boolean
  readonly left: number
  readonly top: number
}

/** Baked water films keep the high-resolution diffuse artwork underneath.
 * Shared edge opacity and inset marks keep neighboring variants seamless. */
export function paintWetGround(context: CanvasRenderingContext2D, tile: WetGroundTile): void {
  const { environment, variant, night, left, top } = tile
  const theme = WET_GROUND[environment]
  const random = createGroundTileRandom(variant, 0x15f306)
  const exposure = night ? .84 : 1
  context.save()
  context.translate(left, top)
  context.globalAlpha = .18
  context.fillStyle = theme.damp
  context.fillRect(0, 0, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
  const count = 4 + Math.floor(random() * 3)
  const inset = 46
  const span = GROUND_TILE_SIZE - 2 * inset
  for (let i = 0; i < count; i++) {
    context.save()
    context.translate(inset + random() * span, inset + random() * span)
    paintPuddle(context, theme, random, exposure)
    context.restore()
  }
  context.restore()
}
