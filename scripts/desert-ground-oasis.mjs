import { canvas, dot, mix, noise, randomSource, rgba, SIZE, smooth, TAU, wrapped, writeColor } from './desert-ground-patterns.mjs'

const oasisFields = {
  brush: noise(1634, 8),
  ground: noise(3380, 23),
  grain: noise(2068, 163),
  dust: noise(3210, 81),
  roots: noise(1127, 46),
}
const grasses = [[40, 67, 59], [61, 99, 81], [89, 121, 91], [131, 145, 101], [182, 175, 115]]
const substrate = {
  sand: { red: 187, green: 152, blue: 93 },
  grass: { red: 66, green: 105, blue: 83 },
  edge: 0.22,
  canopy: 0.84,
  edgeBlend: 0.58,
}
const floral = { opacity: 0.72, attempts: 54, cluster: 4 }
const blossoms = [[218, 174, 79], [221, 202, 148], [153, 140, 167]]

function cover(x, y) {
  const { brush, ground, roots } = oasisFields
  return smooth(0.28, 0.71, brush(x, y) * 0.55 + ground(x, y) * 0.27 + roots(x, y) * 0.18)
}

function soil(ctx) {
  const image = ctx.createImageData(SIZE, SIZE)
  const color = [0, 0, 0]
  const { ground, grain, dust } = oasisFields
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const density = cover(x, y)
      const grit = (grain(x, y) - 0.5) * 16 + (dust(x, y) - 0.5) * 13
      const shade = smooth(0.3, 0.85, density) * (dust(x, y) - 0.5) * 22
      const tone = (ground(x, y) - 0.5) * 15 + grit + shade
      const packedRoots = smooth(substrate.edge, substrate.canopy, density)
      const transition = mix(packedRoots, density, substrate.edgeBlend)
      color[0] = mix(substrate.sand.red, substrate.grass.red, transition)
      color[1] = mix(substrate.sand.green, substrate.grass.green, transition)
      color[2] = mix(substrate.sand.blue, substrate.grass.blue, transition)
      writeColor(image.data, (y * SIZE + x) * 4, color, tone)
    }
  }
  ctx.putImageData(image, 0, 0)
}

function blade(ctx, x, y, leaf) {
  const { angle, length, color, width } = leaf
  const dx = Math.cos(angle) * length
  const dy = Math.sin(angle) * length
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.quadraticCurveTo(x + dx * 0.44 - dy * 0.16, y + dy * 0.44 + dx * 0.16, x + dx, y + dy)
  ctx.quadraticCurveTo(x + dx * 0.44 - dy * 0.16 + width, y + dy * 0.44 + dx * 0.16 + width, x + width, y + width)
  ctx.fill()
}

function blades(random, density, extent) {
  const leaves = Math.round(4 + density * 7)
  return Array.from({ length: leaves }, (_, index) => ({
    angle: index * TAU / leaves + random() * 0.7,
    length: mix(2, extent, random()),
    color: rgba(grasses[Math.floor(random() * grasses.length)], mix(0.35, 0.82, random())),
    width: mix(0.5, 1.6, random()),
  }))
}

function tuft(ctx, random, x, y, density) {
  const extent = mix(5, 17, random()) * (0.6 + density * 0.55)
  const leaves = blades(random, density, extent)
  wrapped(x, y, extent + 2, (col, row) => {
    dot(ctx, col, row, extent * 0.15, 'rgba(39,58,41,0.38)')
    for (const leaf of leaves) blade(ctx, col, row, leaf)
  })
}

function flower(ctx, random, x, y, palette) {
  const scale = mix(0.65, 1.85, random())
  const angle = random() * TAU
  const color = rgba(palette, floral.opacity)
  wrapped(x, y, 5, (col, row) => {
    dot(ctx, col + 0.7, row + 0.8, scale * 1.55, 'rgba(47,53,30,0.29)')
    for (let petal = 0; petal < 5; petal++) {
      const direction = angle + petal * TAU / 5
      dot(ctx, col + Math.cos(direction) * scale, row + Math.sin(direction) * scale, scale * 0.8, color)
    }
    dot(ctx, col, row, scale * 0.54, '#867034')
  })
}

function blooms(ctx, random) {
  for (let index = 0; index < floral.attempts; index++) {
    const x = random() * SIZE
    const y = random() * SIZE
    const density = cover(x, y)
    if (density < 0.46 || density > 0.88) continue
    const color = blossoms[Math.floor(random() * blossoms.length)]
    for (let bloom = 0; bloom < floral.cluster; bloom++) {
      const dx = (random() - 0.5) * 26
      const dy = (random() - 0.5) * 20
      flower(ctx, random, x + dx, y + dy, color)
    }
  }
}

function scrub(ctx, random) {
  const attempts = 8700
  for (let index = 0; index < attempts; index++) {
    const x = random() * SIZE
    const y = random() * SIZE
    const density = cover(x, y)
    if (random() < 0.035 + density * density) tuft(ctx, random, x, y, density)
  }
}

export function oasis() {
  const ctx = canvas()
  soil(ctx)
  const random = randomSource(12891)
  scrub(ctx, random)
  blooms(ctx, random)
  return ctx.canvas
}
