import { TAU } from '@/domain/config'
import { createGroundTileRandom, GROUND_TILE_SIZE } from './groundTexture'

const SALT = 0x5ee17
const RANDOM_MIDPOINT = .5
const RADIUS_TO_DIAMETER = 2
const CLUMP = {
  maxPerTile: 5, minTufts: 2, tuftCountRange: 6,
  floweringClumpChance: .38, floweringTuftChance: .56,
  broadVariantInterval: 2, positionJitter: 18,
  broad: { spread: 36, minSize: 7, sizeRange: 9 },
  standard: { spread: 68, minSize: 2.6, sizeRange: 5.6 },
}
const SHADOW = { offset: 2, gradientRadiusScale: 1.65, drawRadiusScale: 2 }
const LEAVES = { opacity: .82, stalks: 16, minReach: .32, reachRange: .88, bendAlong: .56, bendAcross: .14 }
const FLOWER = { stalkInterval: 5, minRadius: .55, radiusRange: .62 }
const DAY = { shade: '#112f2599', leaf: '#46733a', tip: '#9ba84c', seed: '#ffe9aa', daisy: '#fffbec' }
const NIGHT = { shade: '#06191780', leaf: '#1b392b', tip: '#51633e', seed: '#968765', daisy: '#a6b6ae' }

type Patch = { x: number; y: number; size: number; flowering: boolean }
type Palette = typeof DAY
type Random = () => number

/** Unequal clusters leave quiet stretches between groups. A plant is much
 * smaller than a collidable shrub and cannot project over the track. */
export function meadowTufts(variant: number): Patch[] {
  const random = createGroundTileRandom(variant, SALT)
  const patches: Patch[] = []
  const clusters = 1 + variant % CLUMP.maxPerTile
  for (let i = 0; i < clusters; i++) {
    const cx = random() * GROUND_TILE_SIZE
    const cy = random() * GROUND_TILE_SIZE
    const angle = random() * TAU
    const count = CLUMP.minTufts + Math.floor(random() * CLUMP.tuftCountRange)
    const flowers = random() < CLUMP.floweringClumpChance
    const broad = i === 0 && variant % CLUMP.broadVariantInterval === 1
    const { spread, minSize, sizeRange } = broad ? CLUMP.broad : CLUMP.standard
    for (let tuft = 0; tuft < count; tuft++) {
      const offset = (random() - RANDOM_MIDPOINT) * spread
      const x = cx + offset * Math.cos(angle) + (random() - RANDOM_MIDPOINT) * CLUMP.positionJitter
      const y = cy + offset * Math.sin(angle) + (random() - RANDOM_MIDPOINT) * CLUMP.positionJitter
      const size = minSize + random() * sizeRange
      patches.push({ x, y, size, flowering: flowers && random() < CLUMP.floweringTuftChance })
    }
  }
  return patches
}

function paintTuft(context: CanvasRenderingContext2D, patch: Patch, leaves: HTMLCanvasElement, palette: Palette, random: Random) {
  const { x, y, size } = patch
  const shadowX = x + SHADOW.offset, shadowY = y + SHADOW.offset
  const shadowRadius = size * SHADOW.drawRadiusScale
  const shadowDiameter = shadowRadius * RADIUS_TO_DIAMETER
  const leafDiameter = size * RADIUS_TO_DIAMETER
  const shade = context.createRadialGradient(shadowX, shadowY, 0, shadowX, shadowY, size * SHADOW.gradientRadiusScale)
  shade.addColorStop(0, palette.shade)
  shade.addColorStop(1, 'transparent')
  context.fillStyle = shade
  context.fillRect(shadowX - shadowRadius, shadowY - shadowRadius, shadowDiameter, shadowDiameter)
  context.drawImage(leaves, x - size, y - size, leafDiameter, leafDiameter)
  for (let i = 0; i < LEAVES.stalks; i++) {
    const direction = random() * TAU
    const reach = size * (LEAVES.minReach + random() * LEAVES.reachRange)
    const dx = Math.cos(direction) * reach
    const dy = Math.sin(direction) * reach
    context.fillStyle = dx + dy < 0 ? palette.tip : palette.leaf
    context.beginPath()
    context.moveTo(x, y)
    context.lineTo(x + dx * LEAVES.bendAlong - dy * LEAVES.bendAcross, y + dy * LEAVES.bendAlong + dx * LEAVES.bendAcross)
    context.lineTo(x + dx, y + dy)
    context.fill()
    if (patch.flowering && i % FLOWER.stalkInterval === 0) {
      context.fillStyle = i === 0 ? palette.seed : palette.daisy
      context.beginPath()
      context.arc(x + dx, y + dy, FLOWER.minRadius + random() * FLOWER.radiusRange, 0, TAU)
      context.fill()
    }
  }
}

export function paintMeadowUndergrowth(context: CanvasRenderingContext2D, leaves: HTMLCanvasElement, variant: number, night: boolean, padding: number) {
  const random = createGroundTileRandom(variant, SALT + 1)
  context.save()
  context.translate(padding, padding)
  context.globalAlpha = LEAVES.opacity
  context.imageSmoothingQuality = 'high'
  for (const patch of meadowTufts(variant)) paintTuft(context, patch, leaves, night ? NIGHT : DAY, random)
  context.restore()
}
