import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TexturePaint } from '@/domain/track/texturePaint'
import { createGroundCellArt } from '@/presentation/environments/groundCellArt'
import { repaintGroundPaintTile } from '@/presentation/environments/groundPaintLayer'
import { GROUND_TILE_SIZE, type GroundTile } from '@/presentation/environments/groundTexture'
import { paintSurface } from '@/presentation/environments/texturePaint'
import { bakeRacePages, planRaceAtlas, type RaceAtlasTextureManager, type RacePageFrame } from './raceBitmapAtlas'

const PAGE_SIZE = 2048
const KIB = 1024
const MIB = KIB * KIB
const LAYER_MIB = { variants: 10, hd: 48, low: 24 }
const CELL_BUDGET = LAYER_MIB.variants * MIB
// Three cells per axis, including gutters. Keep the live texture set small.
const HD_MAX = 680
const LOW_MAX = 382

export function paintAtlasPlan(count: number, hd: boolean) {
  return planRaceAtlas(count, (hd ? LAYER_MIB.hd : LAYER_MIB.low) * MIB, {
    pageSize: PAGE_SIZE, maxResolution: hd ? HD_MAX : LOW_MAX,
  })
}

interface PaintJob {
  readonly paint: TexturePaint
  readonly night: boolean
  readonly hd: boolean
  readonly wet: boolean
  readonly environment?: TrackEnvironmentId
}

export interface PaintedGroundAtlas {
  frame(tile: GroundTile): RacePageFrame
  destroy(): void
}

function* bakeGround(textures: RaceAtlasTextureManager, job: PaintJob, keys: string[]): Generator<number, PaintedGroundAtlas | undefined, void> {
  const { night, hd, wet, paint, environment = 'grass' } = job
  const { cells, index } = createGroundCellArt(night, hd, wet, environment)
  const variants: RacePageFrame[] = []
  const painted = new Map<string, RacePageFrame>()
  const cellPlan = planRaceAtlas(cells.length, CELL_BUDGET, { pageSize: PAGE_SIZE, maxResolution: GROUND_TILE_SIZE })
  yield* bakeRacePages({
    textures, keys, entries: cells, plan: cellPlan, bake: cell => cell,
    register: (_, frame) => variants.push(frame),
  })
  const plan = paintAtlasPlan(paint.length, hd)
  const layer = paintSurface(plan.resolution)
  yield* bakeRacePages({
    textures, keys, entries: paint, plan,
    bake(chunk, size) {
      const cell = cells[index(chunk.x, chunk.y)]
      if (!cell) throw new Error('Missing decoration cell')
      repaintGroundPaintTile(layer, { chunk, paint, night, wet, environment })
      // The brush layer already contains the final premultiplied colour.
      // Place the clipped decoration underneath it in the same scratch buffer.
      layer.globalCompositeOperation = 'destination-over'
      layer.drawImage(cell, 0, 0, size, size)
      layer.globalCompositeOperation = 'source-over'
      return layer.canvas
    },
    register: ({ x, y }, frame) => painted.set(`${x}:${y}`, frame),
  })
  return {
    frame({ x, y }) {
      const frame = painted.get(`${x}:${y}`) ?? variants[index(x, y)]
      if (!frame) throw new Error('Missing ground atlas frame')
      return frame
    },
    destroy: () => release(textures, keys),
  }
}

function release(textures: RaceAtlasTextureManager, keys: string[]): void {
  for (const key of keys.splice(0)) textures.remove(key)
}

interface Pending extends PaintJob {
  readonly keys: string[]
  readonly work: ReturnType<typeof bakeGround>
  ready?: PaintedGroundAtlas
}

// Flyover and race creation advance the same job. The race takes ownership
// on bind, so replacing a preview cannot retire an active race's pages.
const pending = new WeakMap<RaceAtlasTextureManager, Pending>()

export function discardGroundPreview(textures: RaceAtlasTextureManager): void {
  const job = pending.get(textures)
  if (!job) return
  pending.delete(textures)
  job.work.return(undefined)
  release(textures, job.keys)
}

function groundJob(textures: RaceAtlasTextureManager, options: PaintJob): Pending {
  const current = pending.get(textures)
  if (current && current.night === options.night && current.hd === options.hd &&
    current.wet === options.wet && current.paint === options.paint && current.environment === options.environment) return current
  discardGroundPreview(textures)
  const keys: string[] = []
  const job = { ...options, keys, work: bakeGround(textures, options, keys) }
  pending.set(textures, job)
  return job
}

export function* preparePaintedGround(textures: RaceAtlasTextureManager, options: PaintJob): Generator<void, void, void> {
  const job = groundJob(textures, options)
  try {
    while (!job.ready && pending.get(textures) === job) {
      const next = job.work.next()
      if (!next.done) yield
      else if (next.value) job.ready = next.value
      else return
    }
  } catch (error) {
    discardGroundPreview(textures)
    throw error
  }
}

export function takePaintedGround(textures: RaceAtlasTextureManager, options: PaintJob): PaintedGroundAtlas {
  for (const _step of preparePaintedGround(textures, options)) { /* Finish before the first race frame. */ }
  const atlas = pending.get(textures)?.ready
  if (!atlas) throw new Error('Painted ground preparation was interrupted')
  pending.delete(textures)
  return atlas
}
