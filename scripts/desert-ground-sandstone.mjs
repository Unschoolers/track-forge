import { canvas, fractures, mix, noise, SIZE, smooth, TAU, writeColor } from './desert-ground-patterns.mjs'

const stoneFields = {
  plates: fractures(621, 8),
  splinters: fractures(811, 15),
  shiftX: noise(672, 27),
  shiftY: noise(349, 26),
  lamina: noise(893, 6),
  varnish: noise(231, 12),
  weathering: noise(704, 47),
  grain: noise(760, 233),
}

function sandstoneColor(x, y, channels) {
  const { plates, splinters, shiftX, shiftY, lamina, varnish, weathering, grain } = stoneFields
  const feather = weathering(x, y) - 0.5
  const fleck = grain(x, y) - 0.5
  const bend = lamina(x, y)
  const plate = plates(x + (shiftX(x, y) - 0.5) * 30, y + (shiftY(x, y) - 0.5) * 32)
  const splinter = splinters(x + feather * 5, y + bend * 20)
  const band = ((x + y * 3) / SIZE + bend * 0.17) * TAU
  const bedding = Math.sin(band * 9 + Math.sin(band * 4)) * 5 + Math.sin(band * 21) * 2
  const layer = smooth(0.45, 0.93, Math.sin(band * 5)) * (7 + feather * 12)
  const hairline = (1 - smooth(0, 1.7, splinter.edge)) * smooth(0.59, 0.79, bend + feather * 0.28)
  const stain = smooth(0.56, 0.83, varnish(x, y) + feather * 0.18)
  const gorge = 1 - smooth(0.55, 3.7 + bend * 2.3, plate.edge + feather * 2)
  const chipped = smooth(0.9, 4.2, plate.edge) * (1 - smooth(3.7, 13, plate.edge))
  const warmth = mix(-8, 12, plate.tone) + bend * 5
  const dust = smooth(0.57, 0.83, bend + feather * 0.36)
  channels[0] = 163 + warmth - stain * 35 - gorge * 74
  channels[1] = 86 + warmth * 0.73 - stain * 19 - gorge * 37 + dust * 13
  channels[2] = 53 + warmth * 0.43 - stain * 3 - gorge * 18 + dust * 15
  return bedding + layer + chipped * 10 + feather * 19 + fleck * 16 - hairline * 24
}

export function sandstone() {
  const ctx = canvas()
  const image = ctx.createImageData(SIZE, SIZE)
  const color = [0, 0, 0]
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const tone = sandstoneColor(x + 0.5, y + 0.5, color)
      writeColor(image.data, (y * SIZE + x) * 4, color, tone)
    }
  }
  ctx.putImageData(image, 0, 0)
  return ctx.canvas
}
