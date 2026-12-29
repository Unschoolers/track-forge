import { TAU } from '@/domain/config'
import { createGroundTileRandom, GROUND_TILE_SIZE } from '../groundTexture'

const PHOSPHOR = ['#b6ffd7', '#ffeab0', '#a9e8ff', '#dfc2ff'] as const
const DUST_COUNT = 21
const DUST_INSET = 5
const GLOW = 2.8
const INSET = 32
const CONSTELLATION = [[-47, 14], [-21, 21], [-6, -4], [17, -12], [39, -6], [49, -26]] as const
const STAR_SEED = 0xad79
const DIAMOND = 4
const STAR = 5
const HALF = .5

function radiance(ctx: CanvasRenderingContext2D, radius: number, color: string): void {
  const reach = radius * GLOW
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, reach)
  halo.addColorStop(0, `${color}96`)
  halo.addColorStop(.38, `${color}47`)
  halo.addColorStop(1, `${color}00`)
  ctx.fillStyle = halo
  ctx.fillRect(-reach, -reach, reach * 2, reach * 2)
  ctx.fillStyle = color
}

export function glowStar(ctx: CanvasRenderingContext2D, radius: number, color: string, points = STAR): void {
  radiance(ctx, radius, color)
  ctx.beginPath()
  const inner = points === STAR ? .48 : .28
  for (let i = 0; i < points * 2; i++) {
    const angle = Math.PI * i / points
    const length = i % 2 ? radius * inner : radius
    ctx.lineTo(Math.sin(angle) * length, -Math.cos(angle) * length)
  }
  ctx.closePath()
  ctx.fill()
}

function crescent(ctx: CanvasRenderingContext2D): void {
  const radius = 10
  radiance(ctx, radius, PHOSPHOR[1])
  ctx.beginPath()
  ctx.arc(0, 0, radius, Math.PI * .22, -Math.PI * .72)
  ctx.quadraticCurveTo(-7, 8, 7.7, 6.4)
  ctx.fill()
}

function constellation(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = '#baffed62'
  ctx.lineWidth = .8
  ctx.setLineDash([2, 3])
  ctx.beginPath()
  for (const [x, y] of CONSTELLATION) ctx.lineTo(x, y)
  ctx.stroke()
  for (const [index, [x, y]] of CONSTELLATION.entries()) {
    ctx.save()
    ctx.translate(x, y)
    glowStar(ctx, index % 2 ? 2.4 : 4.2, PHOSPHOR[0], DIAMOND)
    ctx.restore()
  }
}

/** Aligned across the carpet and the paint mask, with transparent gutters.
 * Only invoked while baking the eight reusable tiles or editing a chunk. */
export function paintNightSky(ctx: CanvasRenderingContext2D, variant: number, padding = 0): void {
  const random = createGroundTileRandom(variant, STAR_SEED)
  ctx.save()
  ctx.translate(padding, padding)
  ctx.globalCompositeOperation = 'source-over'
  for (let i = 0; i < DUST_COUNT; i++) {
    const x = DUST_INSET + random() * (GROUND_TILE_SIZE - DUST_INSET * 2)
    const y = DUST_INSET + random() * (GROUND_TILE_SIZE - DUST_INSET * 2)
    ctx.globalAlpha = .3 + random() * HALF
    ctx.fillStyle = PHOSPHOR[i % PHOSPHOR.length] ?? PHOSPHOR[0]
    ctx.beginPath()
    ctx.arc(x, y, .4 + random() * .9, 0, TAU)
    ctx.fill()
  }
  for (let i = 0; i < 4; i++) {
    ctx.save()
    ctx.globalAlpha = .74
    const span = GROUND_TILE_SIZE * HALF - INSET * 2
    ctx.translate(INSET + i % 2 * GROUND_TILE_SIZE * HALF + random() * span,
      INSET + Math.floor(i * HALF) * GROUND_TILE_SIZE * HALF + random() * span)
    ctx.rotate(random() * 1.4 - .7)
    if (i === 0 && variant === 3) crescent(ctx)
    else glowStar(ctx, 3 + random() * 6.5, PHOSPHOR[(variant + i) % PHOSPHOR.length] ?? PHOSPHOR[0], i % 2 ? DIAMOND : STAR)
    ctx.restore()
  }
  if (variant % 3 === 0) {
    ctx.globalAlpha = .82
    ctx.translate(GROUND_TILE_SIZE * HALF, GROUND_TILE_SIZE * HALF)
    ctx.rotate(random() * TAU)
    constellation(ctx)
  }
  ctx.restore()
}
