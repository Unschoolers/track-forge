import { isMagentaPaint } from '../src/presentation/paintKey.ts'
import { rng } from './desert-outposts-art.mjs'
import { base } from './desert-outposts-base.mjs'
import { ghost } from './desert-outposts-ghost.mjs'
import { rallyCamp } from './desert-outposts-rally.mjs'
import { route } from './desert-outposts-route.mjs'

const cellSize = 256
const columns = 4
const rows = 6
const gutter = 8
const seed = 6409
const minimumPaint = 0.02
const minimumLights = 8
const glowChannels = [255, 220, 133]

function cellStats(ctx, x, y, index) {
  const { data } = ctx.getImageData(x, y, cellSize, cellSize)
  let visible = 0
  let painted = 0
  let lights = 0
  for (let pixel = 0; pixel < data.length; pixel += 4) {
    const [red, green, blue, alpha] = data.subarray(pixel, pixel + 4)
    if (alpha === 0) continue
    const left = (pixel / 4) % cellSize
    const top = Math.floor(pixel / 4 / cellSize)
    if (Math.min(left, top, cellSize - 1 - left, cellSize - 1 - top) < gutter) {
      throw new Error(`Desert outpost ${index} crosses the transparent atlas gutter`)
    }
    visible += alpha
    if (isMagentaPaint(red, green, blue)) painted += alpha
    if (red === glowChannels[0] && green === glowChannels[1] && blue === glowChannels[2]) lights += 1
  }
  const coverage = painted / Math.max(visible, 1)
  if (coverage < minimumPaint || lights < minimumLights) {
    throw new Error(`Desert outpost ${index} has paint coverage ${coverage} and ${lights} warm light pixels`)
  }
  return { coverage, lights }
}

export function renderAtlas() {
  const cells = [...route, ...ghost, ...base, ...rallyCamp]
  if (cells.length !== columns * rows) throw new Error('Desert outposts must fill the 4×6 atlas')
  const canvas = document.createElement('canvas')
  canvas.width = columns * cellSize
  canvas.height = rows * cellSize
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  for (const [index, draw] of cells.entries()) {
    const x = (index % columns) * cellSize
    const y = Math.floor(index / columns) * cellSize
    ctx.save()
    ctx.translate(x, y)
    draw(ctx, rng(seed + index))
    ctx.restore()
  }
  const stats = cells.map((_, index) => cellStats(ctx, (index % columns) * cellSize, Math.floor(index / columns) * cellSize, index))
  return { png: canvas.toDataURL('image/png').split(',')[1], stats }
}
