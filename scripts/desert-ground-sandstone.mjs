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
  drift: noise(1197, 13),
}

const SEAM = {
  inner: 0.4, spread: 3.1, roughness: 1.5, red: 33, green: 24, blue: 14,
  lipReach: 4.9, lightSample: 2.4, warmLip: 9,
}
const SAND = {
  windStretch: 3, start: 0.55, full: 0.82, red: 202, green: 141, blue: 92, opacity: 0.53,
}

function fractureLight(plates, x, y, edge) {
  const nearerSun = plates(x - SEAM.lightSample, y - SEAM.lightSample).edge
  const edgeFace = smooth(0, SEAM.lightSample, edge - nearerSun)
  return edgeFace * (1 - smooth(SEAM.inner, SEAM.lipReach, edge)) * SEAM.warmLip
}

function sandstoneColor(x, y, channels) {
  const { plates, splinters, shiftX, shiftY, lamina, varnish, weathering, grain, drift } = stoneFields
  const feather = weathering(x, y) - 0.5
  const fleck = grain(x, y) - 0.5
  const bend = lamina(x, y)
  const plateX = x + (shiftX(x, y) - 0.5) * 30
  const plateY = y + (shiftY(x, y) - 0.5) * 32
  const plate = plates(plateX, plateY)
  const splinter = splinters(x + feather * 5, y + bend * 20)
  const band = ((x + y * 3) / SIZE + bend * 0.17) * TAU
  const bedding = Math.sin(band * 9 + Math.sin(band * 4)) * 5 + Math.sin(band * 21) * 2
  const layer = smooth(0.45, 0.93, Math.sin(band * 5)) * (7 + feather * 12)
  const hairline = (1 - smooth(0, 1.7, splinter.edge)) * smooth(0.59, 0.79, bend + feather * 0.28)
  const stain = smooth(0.56, 0.83, varnish(x, y) + feather * 0.18)
  const seam = 1 - smooth(SEAM.inner, SEAM.spread + bend, plate.edge + feather * SEAM.roughness)
  const lip = plate.edge < SEAM.lipReach ? fractureLight(plates, plateX, plateY, plate.edge) : 0
  const warmth = mix(-7, 10, plate.tone) + bend * 5
  const deposit = smooth(SAND.start, SAND.full, drift(plateX, plateY * SAND.windStretch) + feather * 0.35) * SAND.opacity
  channels[0] = mix(169 + warmth - stain * 20 - seam * SEAM.red + lip, SAND.red, deposit)
  channels[1] = mix(92 + warmth * 0.73 - stain * 12 - seam * SEAM.green + lip * 0.66, SAND.green, deposit)
  channels[2] = mix(57 + warmth * 0.43 - stain * 3 - seam * SEAM.blue + lip * 0.28, SAND.blue, deposit)
  return bedding + layer + feather * 19 + fleck * 14 - hairline * 12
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
