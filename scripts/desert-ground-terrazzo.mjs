import { canvas, dot, noise, rgba, SIZE, smooth, TAU, writeColor } from './desert-ground-patterns.mjs'

const TILES = 4
const TILE = SIZE / TILES
const terrazzoFields = {
  mica: noise(10612, 240),
  aggregate: noise(33038, 128),
  cloud: noise(17083, 19),
  veins: noise(17912, 11),
  drift: noise(1016, 7),
}
const brass = [[166, 121, 65], [122, 86, 48], [193, 153, 82], [153, 106, 53]]
const ivory = [[204, 188, 148], [165, 146, 103], [219, 202, 159], [181, 157, 116]]
const INLAY = { inset: 6.5, feather: 1.3, red: 28, green: 18, blue: 7 }
const MARBLE = { veinCenter: 0.38, veinSoftness: 0.25, threadOffset: 0.12, threadSoftness: 0.07 }
const MEDALLION = { longRay: 45, shortRay: 34, quietRay: 19, diagonal: 20, quietDiagonal: 8, border: 59, quietBorder: 39 }

function tileEdge(point) {
  const local = point % TILE
  const bevel = smooth(1, 4.5, local) * (1 - smooth(4.5, 8, local))
  const joint = 1 - smooth(1, 3.4, Math.min(local, TILE - local))
  return bevel * 16 - joint * 22
}

function inlay(point) {
  const local = point % TILE
  return 1 - smooth(0, INLAY.feather, Math.abs(INLAY.inset - Math.min(local, TILE - local)))
}

function slateColor(x, y, channels) {
  const { mica, aggregate, cloud, veins, drift } = terrazzoFields
  const mineral = cloud(x, y) - 0.5
  const offset = drift(x, y)
  const twist = veins(x, y)
  const warped = (x + y * 2) / SIZE * TAU + offset * 2 + twist * 0.5
  const band = Math.sin(warped * 4)
  const veinDistance = Math.abs(band - MARBLE.veinCenter)
  const vein = (1 - smooth(0, MARBLE.veinSoftness, veinDistance)) * smooth(0.4, 0.78, twist)
  const thread = (1 - smooth(0, MARBLE.threadSoftness, Math.abs(veinDistance - MARBLE.threadOffset))) * vein
  const gold = Math.max(inlay(x), inlay(y))
  const salt = smooth(0.63, 0.91, mica(x, y) * 0.72 + aggregate(x, y) * 0.28)
  channels[0] = 30 + mineral * 21 + vein * 15 + thread * 16 + salt * 47 + gold * INLAY.red
  channels[1] = 55 + mineral * 31 + vein * 25 + thread * 19 + salt * 40 + gold * INLAY.green
  channels[2] = 52 + mineral * 24 + vein * 23 + thread * 15 + salt * 28 + gold * INLAY.blue
  return tileEdge(x) + tileEdge(y)
}

function slate(ctx) {
  const image = ctx.createImageData(SIZE, SIZE)
  const color = [0, 0, 0]
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const tone = slateColor(x + 0.5, y + 0.5, color)
      writeColor(image.data, (y * SIZE + x) * 4, color, tone)
    }
  }
  ctx.putImageData(image, 0, 0)
}

function polygon(ctx, vertices) {
  ctx.beginPath()
  ctx.moveTo(...vertices[0])
  for (const vertex of vertices.slice(1)) ctx.lineTo(...vertex)
  ctx.closePath()
}

function triangle(ctx, color, vertices) {
  polygon(ctx, vertices)
  ctx.fillStyle = color
  ctx.fill()
}

function ray(ctx, angle, length, palette) {
  ctx.save()
  ctx.rotate(angle)
  const waist = length * 0.13
  const bevel = length * 0.24
  const crest = -Math.min(5, bevel)
  triangle(ctx, rgba(palette[0], 0.94), [[-waist, -bevel], [0, -length], [0, crest]])
  triangle(ctx, rgba(palette[1], 0.94), [[0, crest], [0, -length], [waist, -bevel]])
  triangle(ctx, rgba(palette[2], 0.93), [[-waist, -bevel], [0, crest], [0, 0]])
  triangle(ctx, rgba(palette[3], 0.93), [[0, crest], [waist, -bevel], [0, 0]])
  ctx.restore()
}

function border(ctx, span) {
  const points = [[0, -span], [span, 0], [0, span], [-span, 0]]
  ctx.lineWidth = 1.5
  ctx.strokeStyle = 'rgba(147,134,80,0.39)'
  polygon(ctx, points)
  ctx.stroke()
  for (const [x, y] of points) dot(ctx, x, y, 2.2, 'rgba(177,153,92,0.58)')
}

function medallion(ctx, x, y, main) {
  ctx.save()
  ctx.translate(x, y)
  const spokes = 4
  for (let index = 0; index < spokes; index++) {
    const angle = index * TAU / spokes
    const length = main ? (index % 2 === 0 ? MEDALLION.longRay : MEDALLION.shortRay) : MEDALLION.quietRay
    ray(ctx, angle, length, main ? ivory : brass)
    ray(ctx, angle + TAU / 8, main ? MEDALLION.diagonal : MEDALLION.quietDiagonal, brass)
  }
  border(ctx, main ? MEDALLION.border : MEDALLION.quietBorder)
  dot(ctx, 0, 0, main ? 4.6 : 3, main ? '#bfa873' : '#b5a06b')
  ctx.restore()
}

export function terrazzo() {
  const ctx = canvas()
  slate(ctx)
  for (let row = 0; row < TILES; row++) {
    for (let col = 0; col < TILES; col++) medallion(ctx, (col + 0.5) * TILE, (row + 0.5) * TILE, (row + col) % 2 === 0)
  }
  return ctx.canvas
}
