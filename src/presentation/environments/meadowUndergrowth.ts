import { createGroundTileRandom, GROUND_TILE_SIZE } from './groundTexture'

const SALT = 0x5ee17
const CLUMPS = 4
const TAU = 2 * Math.PI
const STALKS = 16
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
  for (let i = 0; i < CLUMPS; i++) {
    const cx = random() * GROUND_TILE_SIZE
    const cy = random() * GROUND_TILE_SIZE
    const angle = random() * TAU
    const count = 2 + Math.floor(random() * 6)
    const flowers = random() < .38
    for (let tuft = 0; tuft < count; tuft++) {
      const offset = (random() - .5) * 68
      const x = cx + offset * Math.cos(angle) + (random() - .5) * 18
      const y = cy + offset * Math.sin(angle) + (random() - .5) * 18
      patches.push({ x, y, size: 2.6 + random() * 5.6, flowering: flowers && random() < .56 })
    }
  }
  return patches
}

function paintTuft(context: CanvasRenderingContext2D, patch: Patch, leaves: HTMLCanvasElement, palette: Palette, random: Random) {
  const { x, y, size } = patch
  const shade = context.createRadialGradient(x + 2, y + 2, 0, x + 2, y + 2, size * 1.65)
  shade.addColorStop(0, palette.shade)
  shade.addColorStop(1, 'transparent')
  context.fillStyle = shade
  context.fillRect(x + 2 - size * 2, y + 2 - size * 2, size * 4, size * 4)
  context.drawImage(leaves, x - size, y - size, size * 2, size * 2)
  for (let i = 0; i < STALKS; i++) {
    const direction = random() * TAU
    const reach = size * (.32 + random() * .88)
    const dx = Math.cos(direction) * reach
    const dy = Math.sin(direction) * reach
    context.fillStyle = dx + dy < 0 ? palette.tip : palette.leaf
    context.beginPath()
    context.moveTo(x, y)
    context.lineTo(x + dx * .56 - dy * .14, y + dy * .56 + dx * .14)
    context.lineTo(x + dx, y + dy)
    context.fill()
    if (patch.flowering && i % 5 === 0) {
      context.fillStyle = i === 0 ? palette.seed : palette.daisy
      context.beginPath()
      context.arc(x + dx, y + dy, .55 + random() * .62, 0, TAU)
      context.fill()
    }
  }
}

export function paintMeadowUndergrowth(context: CanvasRenderingContext2D, leaves: HTMLCanvasElement, variant: number, night: boolean, padding: number) {
  const random = createGroundTileRandom(variant, SALT + 1)
  context.save()
  context.translate(padding, padding)
  context.globalAlpha = .82
  context.imageSmoothingQuality = 'high'
  for (const patch of meadowTufts(variant)) paintTuft(context, patch, leaves, night ? NIGHT : DAY, random)
  context.restore()
}
